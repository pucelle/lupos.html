/** Snapshots a range before hydration inserts or removes siblings in the live list. */
export function copyChildNodes(nodes: ArrayLike<ChildNode>, start = 0, end = nodes.length): ChildNode[] {
	if (!('item' in nodes) || typeof nodes.item !== 'function') {
		return Array.prototype.slice.call(nodes, start, end)
	}

	let item = nodes.item.bind(nodes)
	let copy = new Array<ChildNode>(end - start)

	for (let i = 0; i < copy.length; i++) {
		copy[i] = item(start + i)
	}

	return copy
}
