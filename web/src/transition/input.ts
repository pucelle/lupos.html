import {noop} from 'ff-kit'


/** Concurrent effects on one element share the original input state. */
interface Suspension {
	count: number
	restore: () => void
}


/** Enter and leave can overlap and finish in either order. */
const SUSPENSIONS = {
	enter: new WeakMap<Element, Suspension>(),
	leave: new WeakMap<Element, Suspension>(),
}


/** Let entering controls receive focus. Leaving subtrees become inert. */
export function suspendInput(el: Element, phase: 'enter' | 'leave'): () => void {
	let active = SUSPENSIONS[phase]
	let state = active.get(el)

	if (!state) {
		let restore = phase === 'enter'
			? setStyle(el, 'pointer-events', 'none')
			: makeInert(el)

		state = {count: 0, restore}
		active.set(el, state)
	}

	state.count++

	return () => {
		if (--state.count === 0) {
			active.delete(el)
			state.restore()
		}
	}
}


/** SVG needs the CSS equivalent of the HTML inert attribute. */
function makeInert(el: Element): () => void {
	if (el instanceof SVGElement) {
		return setStyle(el, 'interactivity', 'inert')
	}

	if (el.hasAttribute('inert')) {
		return noop
	}

	el.setAttribute('inert', '')
	return () => el.removeAttribute('inert')
}


/** Preserve existing inline styles, including their priority. */
function setStyle(el: Element, name: string, value: string): () => void {
	let style = (el as HTMLElement | SVGElement).style
	let previous = style.getPropertyValue(name)
	let priority = style.getPropertyPriority(name)
	
	style.setProperty(name, value, 'important')

	return () => style.setProperty(name, previous, priority)
}
