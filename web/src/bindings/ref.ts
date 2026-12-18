import {Component} from '../component'
import {RefBindingBase, PartCallbackParameterMask, Binding} from 'lupos'


const enum RefType {
	Element,
	Component,
	Binding,
}


/**
 * To reference target component or element as a property of current component.
 * - `<el :ref=${this.prop}>`- Reference target element as a property of current component.
 * - `<Com :ref=${this.prop}>`- Reference target component as a property of current component.
 * - `<Com :ref.el=${this.prop}>`- Reference element of target component as a property of current component.
 * - `<XXX :ref.binding=${this.prop}>`- Reference previous binding `:binding=...`.
 * - `<XXX :ref=${function(comOrElOrBinding){...}}>`- Reference target element by a ref function, `this` is current context.
 * 
 * Note `:ref` doesn't support conditional binding: `?:ref`.
 * 
 * Note `:ref` can't visit or bind scoped data. e.g.: following examples will not work:
 * - `<div :ref=${(el) => this.refElWithData(el, localVariable)}>`
 * - `<div :ref=${(el) => if (localVariable) this.refElWithData(el)}>`
 * 
 * Note otherwise:
 * - If element where `:ref` attached get re-used, ref function will not be called.
 * - If element get disconnect from parental state change, ref function will not be called.
 */
export class RefBinding extends RefBindingBase<Component | Element | Binding> implements Binding {

	/** Element hosting the target component. */
	protected readonly el: Element

	/** Select the concrete HTML target before publishing a reference. */
	protected refType: RefType

	constructor(el: Element, context: any, modifiers: ('el' | 'com' | 'binding')[] = []) {
		super(context)
		this.el = el
		this.refType = modifiers.includes('el') ? RefType.Element
			: modifiers.includes('com') ? RefType.Component
			: modifiers.includes('binding') ? RefType.Binding
			: RefType.Element
	}

	/** The component may be unavailable until connection. */
	override afterConnectCallback(param: PartCallbackParameterMask | 0) {
		if (this.refType === RefType.Element) {
			this.setRefValue(this.el)
		}
		else if (this.refType === RefType.Component && !this.refValue) {
			this.setRefValue(Component.from(this.el) ?? null)
		}
		super.afterConnectCallback(param)
	}

	/** An ancestor leaving the document does not change HTML template ownership. */
	override beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		if (param & PartCallbackParameterMask.FromOwnStateChange) {
			super.beforeDisconnectCallback(param)
		}
	}
}
