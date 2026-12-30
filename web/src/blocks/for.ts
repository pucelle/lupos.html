import {DIRECT_PART_CHANGE, EditType, ForBlock as SharedForBlock, ForBlockKey, ForBlockRenderFn, untrack, Updatable, UpdateQueue, getIncrementalId, Part, PartCallbackParameterMask, PartConnectedState} from 'lupos'
import {CompiledTemplateResult, Template, TemplateSlot} from '../template'


/** Represents the DOM rows rendered by a `<lu:for>` block. */
export class ForBlock<T = any> implements Updatable, Part {

	/** The update order within the shared queue. */
	readonly iid: number = getIncrementalId()

	/** The slot that owns the connection state of the rows. */
	readonly slot: TemplateSlot

	/** The optional rendering context exposed to callers. */
	readonly context: any

	/** Whether data changes can enqueue this block. */
	private connected = false

	/** The server-rendered nodes reserved for the first update. */
	private hydrateNodes: ArrayLike<ChildNode> | undefined

	/** The rows in their current DOM order. */
	private templates: Template[] = []

	/** The HTML part remains the only queue and dependency owner. */
	private loop = new SharedForBlock<T, CompiledTemplateResult, Template>(this, this, 'template')

	constructor(slot: TemplateSlot) {
		this.slot = slot
		this.hydrateNodes = this.slot.takeHydrateNodes()
	}

	/** Updates the renderer for individual rows. */
	updateRenderFn(renderFn: ForBlockRenderFn<T, CompiledTemplateResult>) {
		this.loop.updateRenderFn(renderFn)
	}

	/** Changing only the key selector may require row replacements. */
	updateKey(key: ForBlockKey<T>) {
		this.loop.updateKey(key)
	}

	/** Resumes updates when the owning template connects. */
	afterConnectCallback(_param: PartCallbackParameterMask | 0) {
		if (!this.connected) {
			this.connected = true
			this.willUpdate()
		}
	}

	/** Stops tracking data while the slot disconnects the rows. */
	beforeDisconnectCallback(_param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			this.connected = false
			untrack(this)
		}
	}

	/** Captures the input for the next update. */
	updateData(data: Iterable<T>) {
		this.loop.updateData(data)
	}

	/** Detached templates resume updates when they reconnect. */
	willUpdate() {
		if (this.connected) {
			UpdateQueue.enqueue(this)
		}
	}

	/** Renders a snapshot before modifying the current rows or their keys. */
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

		let {keys, results} = rendered
		if (this.hydrateNodes) {
			this.templates = this.slot.$hydrateTemplateResultList(results, this.hydrateNodes)
			this.hydrateNodes = undefined
		}
		else {
			let next = this.reconcile(keys, results)
			if (next !== this.templates) {
				this.templates = next
				this.slot.updateExternalTemplateList(next, true)
			}
		}

		this.loop.commit(keys)
	}

	/** Returns the existing list when only row values change. */
	private reconcile(keys: unknown[], results: CompiledTemplateResult[]) {
		let current = this.templates
		if (current.length === 0) {

			// Returning rows can still be in the DOM while their leave is pending.
			return results.length ? results.map((result, i) => this.placeTemplate(keys[i], result)) : current
		}

		let edits = this.loop.getEdits(keys)
		if (!edits) {
			let next = current
			for (let i = 0; i < results.length; i++) {
				let old = current[i]
				let result = results[i]
				if (old.canUpdateBy(result)) {
					old.update(result.values)
				}
				else {
					if (next === current) {
						next = current.slice()
					}

					next[i] = this.placeTemplate(keys[i], result, old)
					this.releaseTemplate(i, old)
				}
			}

			return next
		}

		let next: Template[] = []
		for (let {type, insertIndex, fromIndex, toIndex} of edits) {
			let old = current[fromIndex]

			if (type === EditType.Delete) {
				this.releaseTemplate(fromIndex, old)
				continue
			}

			let result = results[toIndex]
			let stable = type === EditType.Leave || type === EditType.LeaveModify
			let before = stable ? old : current[insertIndex]

			if (old?.canUpdateBy(result)) {
				if (!stable) {
					old.moveNodesBefore(before?.startInnerPosition ?? this.slot.endOuterPosition)
				}

				old.update(result.values)
				next.push(old)
			}
			else {
				next.push(this.placeTemplate(keys[toIndex], result, before))
				if (old) {
					this.releaseTemplate(fromIndex, old)
				}
			}
		}

		return next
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

		template.update(result.values)
		return template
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
