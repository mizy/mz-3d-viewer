/** Looks up a required element by id; the caller asserts its concrete type (SVG elements included). */
export function el<T extends Element>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`缺少必需的界面元素 #${id}`);
  }
  return node as unknown as T;
}
