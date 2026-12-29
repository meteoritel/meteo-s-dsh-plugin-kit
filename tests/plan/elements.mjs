export function createElement(type, props, ...children) {
  const attributes = { ...props, children: children.flat(Infinity) }
  return typeof type === 'function' ? type(attributes) : { type, props: attributes }
}

export function textOf(node) {
  if (typeof node === 'string') return node
  return node?.props?.children.map(textOf).join('') ?? ''
}
