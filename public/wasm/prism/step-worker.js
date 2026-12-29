// PWA adapter. The Prism module owns the OPFS index and decode lanes. This
// worker owns conversion and cache writes until transfer to the viewer.
importScripts("cad-batches.js", "cad-disk-cache.js", "face-clusters.js");
const stream = createFaceStream();
const linear = Float32Array.from({ length: 256 }, (_, byte) => {
  const x = byte / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});
const logs = [];
let clustered = false;
const laneStats = new Map();
let engine, disk, resume, scale = 1, received = 0, total = 0;
function warn(text) {
  logs.push(text);
  postMessage({ type: "log", text });
}
function fail(error) {
  engine?.terminate();
  postMessage({ type: "error", retryWhole: clustered, error: String(error.message || error) });
}
function progress(label, ratio) {
  postMessage({ type: "progress", stage: "assemble", label, ratio });
}

function publish(message) {
  const buffers = new Set();
  for (const mesh of message.meshes) {
    for (const array of [mesh.position, mesh.normal, mesh.index, mesh.colors, mesh.faceRanges, mesh.faceIds]) {
      if (array) buffers.add(array.buffer);
    }
  }
  for (const batch of message.batches) buffers.add(batch.index.buffer);
  postMessage(message, [...buffers]);
}
function lease(message) {
  return new Promise(resolve => {
    resume = resolve;
    publish(message);
  });
}

function boundsOf(p) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      b[k] = Math.min(b[k], p[i + k]);
      b[k + 3] = Math.max(b[k + 3], p[i + k]);
    }
  }
  if (!b.every(Number.isFinite)) throw Error("Prism 坐标超出显示范围");
  return b;
}

// Prism emits one [body,face,firstIndex,endIndex) per face. Repeated
// placements restart the face sequence. The viewer uses inclusive triangles.
const pathIds = new Map();
function branch([rep, ordinal, name]) {
  const key = rep + "/" + ordinal;
  if (!pathIds.has(key)) pathIds.set(key, pathIds.size + 1);
  return {id:pathIds.get(key),name:name || "Assembly #"+rep};
}

function parts(r) {
  const { positions, normals, indices, colors, spans, names, origin } = r;
  if (r.cluster) return [decodeCluster(r, linear, branch)];
  if (!indices.length) return [];
  if (positions.length !== normals.length || positions.length % 3 || indices.length % 3) throw Error("Prism 网格布局异常");
  for (let i = 0; i < positions.length; i++) positions[i] = (positions[i] + (origin?.[i % 3] ?? 0)) * scale;
  if (r.ranges) return [{ name: r.label, position: positions, normal: normals, index: indices,
    faceRanges: r.ranges, bounds: boundsOf(positions), color: [0.48, 0.57, 0.65] }];
  const meshes = [];
  let first = 0, previous, occurrence = 0;
  for (let i = 0; i < spans.length;) {
    const start = i, id = spans[i];
    do { i += 4; } while (i < spans.length && spans[i] === id && spans[i+1] !== spans[start+1]);
    const end = Number(spans[i-1]);
    if (end > indices.length || end <= first) throw Error("Prism 实体索引异常");
    let lo = Infinity, hi = -1;
    for (let j = first; j < end; j++) {
      lo = Math.min(lo, indices[j]);
      hi = Math.max(hi, indices[j]);
    }
    if (hi >= positions.length / 3) throw Error("Prism 顶点索引越界");
    const position = positions.subarray(3*lo, 3*hi+3);
    const normal = normals.subarray(3*lo, 3*hi+3);
    const index = hi-lo < 65536 ? new Uint16Array(end-first) : indices.subarray(first,end);
    for (let j = first; j < end; j++) index[j-first] = indices[j]-lo;
    const faceRanges = new Uint32Array((i-start)/2), faceIds = new BigUint64Array((i-start)/4);
    let cursor = first;
    for (let j = start; j < i; j += 4) {
      if (Number(spans[j+2]) !== cursor) throw Error("Prism 面索引不连续");
      faceIds[(j-start)/4] = spans[j+1];
      faceRanges[(j-start)/2] = (cursor-first)/3;
      cursor = Number(spans[j+3]);
      if (cursor % 3) throw Error("Prism 三角形范围异常");
      faceRanges[(j-start)/2+1] = (cursor-first)/3-1;
    }
    const color = [linear[colors[lo*4]],linear[colors[lo*4+1]],linear[colors[lo*4+2]]];
    let rgb;
    for (let v = lo+1; v <= hi; v++) {
      if (colors[v*4] === colors[lo*4] && colors[v*4+1] === colors[lo*4+1] && colors[v*4+2] === colors[lo*4+2]) continue;
      rgb = new Float32Array(position.length);
      for (let k = 0; k < rgb.length; k++) rgb[k] = linear[colors[(lo+Math.floor(k/3))*4+k%3]];
      break;
    }
    occurrence = previous === id ? occurrence + 1 : 0;
    previous = id;
    const [label, paths] = names.get(id);
    const assemblyPath = paths[occurrence]?.map(branch);
    const name = label || assemblyPath?.at(-1)?.name || "Body #"+id;
    meshes.push({name, assemblyPath, position, normal, index, bounds:boundsOf(position),
      color, colors:rgb, faceRanges, faceIds});
    first = end;
  }
  if (first !== indices.length) throw Error("Prism 网格缺少实体映射");
  return meshes;
}

async function receive(r) {
  switch (r.stage) {
    case "BREP":
      fileSize = r.normalized;
      progress("Prism · 建立 BREP 几何索引", 0);
      return;
    case "失败": throw Error(r.message);
    case "离散":
      clustered = !!r.clusters;
      total = r.total;
      scale = ({ mm:1, cm:10, m:1000, "µm":0.001, in:25.4 })[r.unit] ?? 1;
      if (!r.unit) warn("未确定长度单位，按毫米显示");
      progress("Prism · 离散曲面", 0.45);
      return;
    case "网格": {
      if (r.warnings?.[0] || r.warnings?.[1] || r.collapsed) {
        warn("缺面 "+r.warnings[0]+"，近似 "+r.warnings[1]+"，退化 "+r.collapsed+" "+r.warnings[2]);
      }
      if (r.cluster && (r.warnings[0] || r.warnings[1] || r.collapsed || r.adjustedVertices)) {
        throw Error("Prism cluster requires whole-body repair");
      }
      const meshes = parts(r);
      if (r.cluster) {
        if (meshes.length !== 1) throw Error("Invalid single body cluster");
        disk?.abandon();
        disk = null;
        const update = stream.append(meshes[0], r.spans);
        if (update) await lease(update);
      } else if (meshes.length) {
        const message = {type:"chunk", meshes, batches:self.packCadBatches(meshes,total >= 64 ? 2 : 64)};
        try { disk?.append(message); } catch { disk?.abandon(); disk = null; }
        await lease(message);
      }
      received += r.count ?? 1;
      progress("Prism · 已离散 "+received+(total ? " / "+total+" 个定义" : " 批"),total ? 0.45+0.54*received/total : null);
      engine.postMessage({op:"next",lane:r.lane});
      return;
    }
    case "完成":
      stream.finish();
      if (clustered && received !== total) throw Error("Missing Prism clusters");
      if (laneStats.size) postMessage({ type: "clusterStats", lanes: [...laneStats.values()] });
      if (r.missing) warn("IGES 未能转换 "+r.missing+" 个面");
      if (r.skipped) warn("IGES 未绘制的曲线、点或组 "+r.skipped);
      if (r.failedShells) warn("IGES 无法重建的壳 "+r.failedShells);
      await disk?.commit(logs).catch(()=>{});
      postMessage({type:"done",meshes:[],batches:[]});
      return;
    case "索引":
      progress("Prism · 索引 "+r.entities+" 条记录",r.bytes/fileSize*0.45);
  }
}

let fileSize;
async function start({file,format,params,cacheRevision,indexName,faceClusters=true,adaptive=true}) {
  fileSize = file.size;
  progress("Prism · 读取 "+format.toUpperCase(),0);
  // Bound digest scratch memory. Larger files go straight to the paged reader.
  if (file.size <= 32*1024*1024 && crypto.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()));
    const fingerprint = Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("");
    await new Promise(resolve=>{resume=resolve;postMessage({type:"fingerprint",fingerprint});});
    let cached;
    try {
      disk = await self.openCadDiskCache(JSON.stringify([cacheRevision,format,fingerprint,params.linearDeflection]));
      cached = await disk.restore();
    } catch { disk = null; }
    if (cached) {
      progress("从本机缓存恢复网格",0.9);
      for (const text of cached.logs) warn(text);
      for (const message of cached.messages) await lease(message);
      postMessage({type:"done",meshes:[],batches:[]});
      return;
    }
  }
  engine = new Worker("./kernel.js",{type:"module"});
  engine.onerror = e=>fail(e.message);
  engine.onmessageerror = ()=>fail("Prism 批次传输失败");
  let pending = Promise.resolve();
  engine.onmessage = ({data})=>{
    pending = pending.then(async () => {
      if (!data.cluster) return receive(data);
      const lane = laneStats.get(data.lane) ?? { peak: 0, longest: 0 };
      lane.peak = Math.max(lane.peak, data.laneBytes);
      lane.longest = Math.max(lane.longest, data.decodeMs);
      lane.finished = performance.now();
      laneStats.set(data.lane, lane);
      stream.enqueue(data);
      for (let packet; (packet = stream.take());) await receive(packet);
    }).catch(fail);
  };
  engine.postMessage({file,format,name:indexName,chord:params.linearDeflection,millimeters:true,faceClusters,adaptive});
}
self.onmessage = ({data})=>{
  if (data.type==="cache-miss" || data.type==="next") {
    const accept = resume; resume = null; accept?.();
  } else start(data).catch(fail);
};
