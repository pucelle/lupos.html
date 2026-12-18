import {TransitionBindingBase} from 'lupos'
import {Transition, TransitionResult} from '../transition'


/** Play DOM effects using the shared part lifecycle. */
export class TransitionBinding<E extends Element = Element> extends TransitionBindingBase<TransitionResult<E>> {

	/** Web animations and per-frame effects for this element. */
	protected transition: Transition

	constructor(el: E, _context: unknown, modifiers?: ('global' | 'local' | 'enter' | 'leave')[] | null) {
		super(modifiers)
		this.transition = new Transition(el)
	}
}
