import {PropsBindingBase, type Binding} from 'lupos'
import {Component} from '../component'


/** Apply :props to a native element or to the component instance on a component tag. */
export class PropsBinding<T extends Element | Component> extends PropsBindingBase<T> implements Binding {

	constructor(target: T, excluded?: readonly string[]) {
		super(target, target instanceof Component, excluded)
	}
}
