import {DIRECT_PART_CHANGE, EditType, ForBlock as SharedForBlock, ForBlockKey, ForBlockRenderFn, untrack, Updatable, UpdateQueue, getIncrementalId, Part, PartCallbackParameterMask, PartConnectedState} from 'lupos'
import {CompiledTemplateResult, HydrateNodesSplitter, Template, TemplateSlot} from '../template'


/** 
 * Make it by compiling:
 * 
 * ```html
 * 	<lu:for ${...}>${(item) => html`
 * 		...
 * 	`}</lu:for>
 * ```
 */
export class ForBlock<T = any> implements Updatable, Part {

	readonly iid: number = getIncrementalId()
	readonly slot: TemplateSlot
	readonly context: any

	private connected: boolean = false
	private hydrateNodes: ArrayLike<ChildNode> | undefined
	private templates: Template[] = []

	/** The HTML part remains the only queue and dependency owner. */
	private loop = new SharedForBlock<T, CompiledTemplateResult, Template>(this, this, 'template')

	constructor(slot: TemplateSlot) {
		this.slot = slot
		this.hydrateNodes = this.slot.takeHydrateNodes()
	}

	/** Update render function. */
	updateRenderFn(renderFn: ForBlockRenderFn<T, CompiledTemplateResult>) {
		this.loop.updateRenderFn(renderFn)
	}

	/** Changing only the key selector may require row replacements. */
	updateKey(key: ForBlockKey<T>) {
		this.loop.updateKey(key)
	}

	afterConnectCallback(_param: PartCallbackParameterMask | 0) {
		if (!this.connected) {
			this.connected = true
			this.willUpdate()
		}
	}

	beforeDisconnectCallback(_param: PartCallbackParameterMask | 0) {
		
		// The bound slot will help to manage all the contents,
		// here we have the only need to manage tracking state.
		if (this.connected) {
			this.connected = false
			untrack(this)
		}
	}

	/** Update data items. */
	updateData(data: Iterable<T>) {
		this.loop.updateData(data)
	}

	/** Detached templates resume updates when they reconnect. */
	willUpdate() {
		if (this.connected) {
			UpdateQueue.enqueue(this)
		}
	}

	update() {
		if (!this.connected || this.slot.connectedState !== PartConnectedState.Connected) {
			return
		}

		let rendered
		try {
			rendered = this.loop.renderItems()
		}
		catch (error) {
			console.warn(error)
			return
		}

		let {keys, results: newResults} = rendered

		if (this.hydrateNodes) {
			this.hydrateData(newResults)
			this.loop.commit(keys)
			return
		}

		let oldTs = this.templates
		let editRecord = this.loop.getEdits(keys)

		if (!editRecord) {
			for (let i = 0; i < newResults.length; i++) {
				let old = oldTs[i]
				let result = newResults[i]
				
				if (old.canUpdateBy(result)) {
					old.update(result.values)
				}
				else {
					oldTs[i] = this.placeTemplate(keys[i], result, old)
					this.releaseTemplate(i, old)
				}
			}
			this.loop.commit(keys)

			return
		}

		this.templates = []

		for (let {type, insertIndex, fromIndex, toIndex} of editRecord) {
			let old = oldTs[fromIndex]

			if (type === EditType.Delete) {
				this.releaseTemplate(fromIndex, old)
				continue
			}

			let result = newResults[toIndex]
			let stable = type === EditType.Leave || type === EditType.LeaveModify
			let before = stable ? old : oldTs[insertIndex]

			if (old?.canUpdateBy(result)) {
				if (stable) {
					old.update(result.values)
				}
				else {
					old.moveNodesBefore(before?.startInnerPosition ?? this.slot.endOuterPosition)
					this.updateTemplate(old, result)
				}
				this.templates.push(old)
			}
			else {
				this.templates.push(this.placeTemplate(keys[toIndex], result, before))
				if (old) {
					this.releaseTemplate(fromIndex, old)
				}
			}
		}

		this.slot.updateExternalTemplateList(this.templates)
		this.loop.commit(keys)
	}

	/** Hydrate data items. */
	private hydrateData(newResults: CompiledTemplateResult[]) {
		let splitter = new HydrateNodesSplitter(this.hydrateNodes!)
	
		this.templates = []

		for (let index = 0; index < newResults.length; index++) {
			let result = newResults[index]
			let nodes = splitter.split(result)
			let newT = result.maker.make(result.context, nodes)

			if (nodes) {
				newT.hydrateNodesBefore(this.slot.endOuterPosition)
			}
			else {
				newT.insertNodesBefore(this.slot.endOuterPosition)
			}

			newT.update(result.values)

			if (this.slot.connectedState === PartConnectedState.Connected) {
				newT.afterConnectCallback(DIRECT_PART_CHANGE)
			}
			
			this.templates.push(newT)
		}

		splitter.clear()
		this.slot.updateExternalTemplateList(this.templates)

		this.hydrateNodes = undefined
	}

	/**
	 * Places a row at its new boundary before reconnecting it,
	 * even if it is still in the DOM from a pending leave.
	 */
	private placeTemplate(key: unknown, result: CompiledTemplateResult, before?: Template) {
		let position = before?.startInnerPosition ?? this.slot.endOuterPosition
		let template = this.loop.takeLeaving(key, row => row.canUpdateBy(result))

		if (template) {
			template.moveNodesBefore(position)
		}
		else {
			template = result.maker.make(result.context)
			template.insertNodesBefore(position)
		}

		this.updateTemplate(template, result)
		return template
	}

	/** A moved row may have been disconnected while changing position. */
	private updateTemplate(t: Template, result: CompiledTemplateResult) {
		t.update(result.values)
		if (this.slot.connectedState === PartConnectedState.Connected) {
			t.afterConnectCallback(DIRECT_PART_CHANGE)
		}
	}

	/** Recycles a row's DOM range only if the row stays absent throughout its leave. */
	private releaseTemplate(index: number, template: Template) {
		let pending = template.beforeDisconnectCallback(DIRECT_PART_CHANGE)
		this.loop.releaseRow(index, template, pending, recycleRow)
	}
}


/** Recycles a row after the shared loop finishes waiting for its disconnect callbacks. */
function recycleRow(template: Template) {
	template.$recycleDisconnectedNodes()
}
