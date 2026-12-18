import type {BindingConstructor as SharedBindingConstructor, Binding} from 'lupos'


/** HTML bindings can omit the context and specialize the permitted modifiers. */
export interface BindingConstructor extends SharedBindingConstructor<Element, any> {
	new (el: Element, context?: any, modifiers?: string[]): Binding
}
