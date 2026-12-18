import {CompiledTemplateResult as SharedResult} from 'lupos'
import type {TemplateMaker} from './template-maker'


/** Retain the HTML runtime identity used by slots and hydration. */
export class CompiledTemplateResult extends SharedResult<TemplateMaker, any[], any> {

	override toString() {
		throw new Error(`Can't use "toString()" after "TemplateResult" compiled!`)
	}
}
