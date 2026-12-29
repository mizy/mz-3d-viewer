//! One instance per geometry job. The caller borrows linear memory until the next export call.
//! Only leaf ranges survive the build. Morton order gives adjacent GPU slots spatial locality.
use std::cell::RefCell;

type Point = [f32; 3];
#[derive(Default)]
struct Job {
    points: Vec<Point>,
    indices: Vec<u32>,
    ranges: Vec<[f32; 8]>,
}
thread_local! { static JOB: RefCell<Job> = RefCell::default(); }

#[derive(Clone, Copy)]
struct Triangle {
    ids: [u32; 3],
    key: u32,
}

// Interleave three 10-bit coordinates. Flat axes contribute zero.
fn spread(mut x: u32) -> u32 {
    x = (x | x << 16) & 0x030000ff;
    x = (x | x << 8) & 0x0300f00f;
    x = (x | x << 4) & 0x030c30c3;
    (x | x << 2) & 0x09249249
}

fn spatial_order(tris: &mut Vec<Triangle>) {
    let mut scratch = vec![tris[0]; tris.len()];
    for shift in [0, 10, 20] {
        let bucket = |t: &Triangle| ((t.key >> shift) & 1023u32) as usize;
        let mut starts = [0usize; 1024];
        for tri in tris.iter() {
            starts[bucket(tri)] += 1;
        }
        let mut next = 0;
        for count in &mut starts {
            let n = *count;
            *count = next;
            next += n;
        }
        for tri in tris.iter() {
            let slot = &mut starts[bucket(tri)];
            scratch[*slot] = *tri;
            *slot += 1;
        }
        std::mem::swap(tris, &mut scratch);
    }
}

fn bounds(points: impl Iterator<Item = Point>) -> (Point, Point) {
    let mut lo = [f32::INFINITY; 3];
    let mut hi = [f32::NEG_INFINITY; 3];
    for p in points {
        for axis in 0..3 {
            lo[axis] = lo[axis].min(p[axis]);
            hi[axis] = hi[axis].max(p[axis]);
        }
    }
    (lo, hi)
}

struct Builder<'a> {
    points: &'a [Point],
    seen: Vec<u32>,
    stamp: u32,
    output: &'a mut Vec<u32>,
    ranges: &'a mut Vec<[f32; 8]>,
}

impl Builder<'_> {
    // Indexed surfaces share vertices. Triangle soup hits the vertex budget first.
    fn fits(&mut self, tris: &[Triangle]) -> bool {
        if tris.len() > 128 {
            return false;
        }
        self.stamp += 1;
        let mut vertices = 0;
        for id in tris.iter().flat_map(|t| t.ids) {
            let mark = &mut self.seen[id as usize];
            if *mark != self.stamp {
                *mark = self.stamp;
                vertices += 1;
                if vertices > 128 {
                    return false;
                }
            }
        }
        true
    }

    fn emit(&mut self, tris: &mut [Triangle]) {
        if self.fits(tris) {
            let first = self.output.len();
            for t in tris.iter() {
                self.output.extend_from_slice(&t.ids);
            }
            let (lo, hi) = bounds(
                self.output[first..]
                    .iter()
                    .map(|&i| self.points[i as usize]),
            );
            self.ranges.push([
                lo[0],
                lo[1],
                lo[2],
                first as f32,
                hi[0],
                hi[1],
                hi[2],
                self.output.len() as f32,
            ]);
            return;
        }
        let mid = tris.len() / 2;
        let (left, right) = tris.split_at_mut(mid);
        self.emit(left);
        self.emit(right);
    }
}

impl Job {
    fn partition(&mut self, slots: usize) -> bool {
        if self.indices.is_empty()
            || self.indices.len() >= 1 << 24
            || self.indices.len() % 3 != 0
            || self.points.iter().flatten().any(|v| !v.is_finite())
        {
            return false;
        }
        let (lo, hi) = bounds(self.points.iter().copied());
        let scale: Point = std::array::from_fn(|k| {
            if hi[k] > lo[k] {
                1023.0 / (hi[k] - lo[k])
            } else {
                0.0
            }
        });
        let mut tris = Vec::with_capacity(self.indices.len() / 3);
        for tri in self.indices.chunks_exact(3) {
            let ids = [tri[0], tri[1], tri[2]];
            if ids.iter().any(|&i| i as usize >= self.points.len()) {
                return false;
            }
            let [a, b, c] = ids.map(|i| self.points[i as usize]);
            let axis = |k: usize| {
                let center = a[k] / 3.0 + b[k] / 3.0 + c[k] / 3.0;
                spread((((center - lo[k]) * scale[k]) as u32).min(1023))
            };
            let key = axis(0) | (axis(1) << 1) | (axis(2) << 2);
            tris.push(Triangle { ids, key });
        }
        spatial_order(&mut tris);
        self.indices.clear();
        self.ranges.clear();
        if slots > 0 {
            for chunk in tris.chunks(tris.len().div_ceil(slots)) {
                let first = self.indices.len();
                for tri in chunk {
                    self.indices.extend_from_slice(&tri.ids);
                }
                let (lo, hi) = bounds(
                    self.indices[first..]
                        .iter()
                        .map(|&i| self.points[i as usize]),
                );
                self.ranges.push([
                    lo[0],
                    lo[1],
                    lo[2],
                    first as f32,
                    hi[0],
                    hi[1],
                    hi[2],
                    self.indices.len() as f32,
                ]);
            }
            return true;
        }
        Builder {
            points: &self.points,
            seen: vec![0; self.points.len()],
            stamp: 0,
            output: &mut self.indices,
            ranges: &mut self.ranges,
        }
        .emit(&mut tris);
        true
    }
}

// Safe staging API: no caller-supplied pointers, no shared allocator or module globals across jobs.
#[unsafe(no_mangle)]
pub extern "C" fn prepare(vertices: u32, count: u32, sequential: bool) -> *mut u32 {
    JOB.with_borrow_mut(|job| {
        job.points.resize(vertices as usize, [0.; 3]);
        job.indices.resize(count as usize, 0);
        if sequential {
            for (i, v) in job.indices.iter_mut().enumerate() {
                *v = i as u32;
            }
        }
        job.indices.as_mut_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn positions() -> *mut Point {
    JOB.with_borrow_mut(|job| job.points.as_mut_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn partition() -> usize {
    JOB.with_borrow_mut(|job| {
        if job.partition(0) {
            job.ranges.len()
        } else {
            0
        }
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn ranges() -> *const [f32; 8] {
    JOB.with_borrow(|job| job.ranges.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn indices() -> *const u32 {
    JOB.with_borrow(|job| job.indices.as_ptr())
}

// The page worker reuses staged positions for all levels. Each draw has a fixed slot budget.
#[unsafe(no_mangle)]
pub extern "C" fn partition_page(slots: u32) -> usize {
    JOB.with_borrow_mut(|job| {
        if slots > 0 && slots <= 128 && job.partition(slots as usize) {
            job.ranges.len()
        } else {
            0
        }
    })
}
