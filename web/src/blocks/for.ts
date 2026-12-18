import {EditType, ForBlock as SharedForBlock, ForBlockKey, ForBlockRenderFn, untrack, Updatable, UpdateQueue, getIncrementalId, Part, PartCallbackParameterMask, PartConnectedState} from 'lupos'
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
	private loop = new SharedForBlock<T, CompiledTemplateResult>(this, this, 'template')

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
		if (this.slot.connectedState !== PartConnectedState.Connected) {
			return
		}

		let rendered
		try {
			rendered = this.loop.renderItems(() => this.connected)
		}
		catch (error) {
			console.warn(error)
			return
		}

		if (!this.connected) {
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
					oldTs[i] = this.createTemplate(result, old)
					this.removeTemplate(old)
				}
			}
			this.loop.commit(keys)

			return
		}

		this.templates = []

		for (let record of editRecord) {
			let {type, insertIndex, fromIndex, toIndex} = record
			let nextOldT = this.getItemAtIndex(oldTs, insertIndex)
			let fromT = this.getItemAtIndex(oldTs, fromIndex)
			let result = toIndex >= 0 ? newResults[toIndex] : null

			if (type === EditType.Leave || type === EditType.LeaveModify) {
				if (fromT!.canUpdateBy(result!)) {
					fromT!.update(result!.values)
					this.templates.push(fromT!)
				}
				else {
					this.templates.push(this.createTemplate(result!, fromT))
					this.removeTemplate(fromT!)
				}
			}
			else if (type === EditType.Move || type === EditType.MoveModify) {
				if (fromT!.canUpdateBy(result!)) {
					this.moveTemplate(fromT!, nextOldT)
					this.updateTemplate(fromT!, result!)
					this.templates.push(fromT!)
				}
				else {
					this.removeTemplate(fromT!)
					this.templates.push(this.createTemplate(result!, nextOldT!))
				}
			}
			else if (type === EditType.Insert) {
				this.templates.push(this.createTemplate(result!, nextOldT!))
			}
			else if (type === EditType.Delete) {
				this.removeTemplate(fromT!)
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
				newT.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
			}
			
			this.templates.push(newT)
		}

		splitter.clear()
		this.slot.updateExternalTemplateList(this.templates)

		this.hydrateNodes = undefined
	}

	private getItemAtIndex<T>(items: T[], index: number): T | null {
		if (index < items.length && index >= 0) {
			return items[index]
		}
		else {
			return null
		}
	}

	private createTemplate(result: CompiledTemplateResult, nextOldT: Template | null) {
		let t = result.maker.make(result.context)

		this.insertTemplate(t, nextOldT)
		this.updateTemplate(t, result)

		return t
	}

	/** A moved row may have been disconnected while changing position. */
	private updateTemplate(t: Template, result: CompiledTemplateResult) {
		t.update(result.values)
		if (this.slot.connectedState === PartConnectedState.Connected) {
			t.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
		}
	}

	private removeTemplate(t: Template) {
		t.recycleNodes()
	}

	private moveTemplate(t: Template, nextOldT: Template | null) {
		let position = nextOldT?.startInnerPosition ?? this.slot.endOuterPosition
		t.moveNodesBefore(position)
	}

	private insertTemplate(t: Template, nextOldT: Template | null) {
		let position = nextOldT?.startInnerPosition ?? this.slot.endOuterPosition
		t.insertNodesBefore(position)
	}
}
