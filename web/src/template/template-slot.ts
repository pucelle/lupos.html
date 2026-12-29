import {SlotPosition, SlotEndOuterPositionType} from './slot-position'
import {Template} from './template'
import {CompiledTemplateResult} from './template-result-compiled'
import {NodeTemplateMaker, TextTemplateMaker} from './template-makers'
import {TemplateMaker} from './template-maker'
import {HydrateNodesSplitter} from './hydration-splitter'
import {PrimitiveRenderResult} from '../component'
import {AwaitBlock, IN_DEV, SlotContentType, TemplateListOperations, updateTemplateResultList, Part, PartCallbackParameterMask, PartConnectedState} from 'lupos'


/** 
 * A `TemplateSlot` locate a slot position `>${...}<` inside a template  literal,
 * it helps to update content of the slot.
 * Must know the content type of slot, otherwise use `DynamicTypedTemplateSlot`.
 * Note `hydrateNodes` should have at least one element if provided.
 */
export class TemplateSlot<T extends SlotContentType | null = SlotContentType | null> implements Part {

	/** 
	 * Indicates whether connected to document.
	 * Can also avoid calls content connect actions twice in update logic and connect callback.
	 */
	connectedState: PartConnectedState = PartConnectedState.Disconnected

	/** The pending leave for the current disconnection. Reconnecting invalidates it. */
	private pendingDisconnect?: Promise<void>

	/** End outer position, indicates where to put new content. */
	readonly endOuterPosition: SlotPosition<SlotEndOuterPositionType>

	/** A promise's resolved content can have a different type from its compiler hint. */
	private contentType: SlotContentType | null = null
	readonly knownContentType: T | null
	private hydrateNodes: ArrayLike<ChildNode> | undefined
	private content: Template | Template[] | null = null
	private request?: AwaitBlock<PrimitiveRenderResult>
	private settled?: {value: PrimitiveRenderResult}
	private listOperations?: TemplateListOperations<Template, CompiledTemplateResult>

	constructor(
		endOuterPosition: SlotPosition<SlotEndOuterPositionType>,
		knownType: T | null = null,
		hydrateNodes: ArrayLike<ChildNode> | undefined = undefined
	) {
		this.endOuterPosition = endOuterPosition
		this.knownContentType = knownType
		this.hydrateNodes = hydrateNodes
	}

	/** Make a template, and use current hydrate nodes if possible. */
	makeTemplate(maker: TemplateMaker, context: any): Template {
		let template = maker.make(context, this.hydrateNodes)

		if (this.hydrateNodes) {
			this.hydrateNodes = undefined
		}

		return template
	}

	/** If have hydrate nodes, take control of it. */
	takeHydrateNodes(): ArrayLike<ChildNode> | undefined {
		if (this.hydrateNodes) {
			let hydrateNodes = this.hydrateNodes
			this.hydrateNodes = undefined
			return hydrateNodes
		}

		return undefined
	}

	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		if (this.connectedState === PartConnectedState.Connected) {
			return
		}

		this.pendingDisconnect = undefined
		this.connectedState = PartConnectedState.Connected
		this.request?.connect()
		if (this.settled) {
			let {value} = this.settled
			this.settled = undefined
			this.applyContent(value, this.identifyContentType(value))
			return
		}

		// May haven't get updated.
		if (!this.content) {
			return
		}

		if (this.contentType === SlotContentType.TemplateResultList) {
			for (let t of this.content as Template[]) {
				t.afterConnectCallback(param)
			}
		}
		else if (this.contentType !== null) {
			(this.content as Template).afterConnectCallback(param)
		}
	}

	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void {
		
		// Already disconnected.
		if (this.connectedState === PartConnectedState.Disconnected) {
			return
		}

		this.request?.disconnect()
		let promiseMay: Promise<void> | void = undefined

		if (this.contentType === SlotContentType.TemplateResult) {
			promiseMay = (this.content as Template).beforeDisconnectCallback(param)
		}
		else if (this.contentType === SlotContentType.TemplateResultList
			&& this.content	// Very rare situation disconnect before `<lu:for>` updated.
		) {
			let promises: Promise<void>[] = []
			
			for (let t of this.content as Template[]) {
				let p = t.beforeDisconnectCallback(param)
				if (p) {
					promises.push(p)
				}
			}

			if (promises.length > 0) {
				promiseMay = Promise.all(promises) as Promise<any>
			}
		}

		this.pendingDisconnect = promiseMay || undefined

		if (promiseMay) {
			this.connectedState = PartConnectedState.Disconnecting

			// The slot may have reconnected and started another leave before this one settles.
			let finish = () => {
				if (this.pendingDisconnect === promiseMay) {
					this.pendingDisconnect = undefined
					this.connectedState = PartConnectedState.Disconnected
				}
			}

			promiseMay.then(finish, finish)
			return promiseMay
		}
		else {
			this.connectedState = PartConnectedState.Disconnected
		}
	}

	/** Whether has some real content rendered. */
	hasContent(): boolean {
		return this.content !== null
	}

	/** 
	 * Update by value parameter after known it's type.
	 * Note value must be strictly of the content type specified.
	 */
	update(value: unknown) {
		let type = value == null ? null : this.knownContentType ?? this.identifyContentType(value)
		if (type !== SlotContentType.Promise) {
			this.request?.dispose()
			this.settled = undefined
		}

		this.applyContent(value, type)
	}

	/** Retain the previous nodes until their replacement promise settles. */
	private applyContent(value: unknown, newContentType: SlotContentType | null) {
		if (newContentType !== SlotContentType.Promise && newContentType !== this.contentType) {
			this.clearContent()
			this.contentType = newContentType
		}

		if (this.hydrateNodes) {
			this.hydrate(value, newContentType)
			return
		}
		
		if (newContentType === SlotContentType.TemplateResult) {
			this.updateTemplateResult(value as CompiledTemplateResult)
		}
		else if (newContentType === SlotContentType.TemplateResultList) {
			this.updateTemplateResultList(value as CompiledTemplateResult[])
		}
		else if (newContentType === SlotContentType.Text) {
			this.updateText(value)
		}
		else if (newContentType === SlotContentType.Node) {
			this.updateNode(value as ChildNode)
		}
		else if (newContentType === SlotContentType.Promise) {
			this.updatePromise(value as Promise<PrimitiveRenderResult>)
		}
	}

	/** Reuse the same request during hydration and ordinary rendering. */
	private updatePromise(value: Promise<PrimitiveRenderResult>) {
		this.request ??= new AwaitBlock<PrimitiveRenderResult>(result => {
			if (this.connectedState === PartConnectedState.Connected) {
				this.applyContent(result, this.identifyContentType(result))
			}
			else {
				this.settled = {value: result}
			}
		}, error => console.warn(error))

		if (this.request.update(value)) {
			this.settled = undefined
			if (this.connectedState === PartConnectedState.Connected) {
				this.request.connect()
			}
		}
	}

	/** 
	 * Hydrate by value parameter after known it's type.
	 * Note value must be strictly of the content type specified.
	 */
	hydrate(value: unknown, newContentType: SlotContentType | null) {
		if (newContentType === SlotContentType.TemplateResult) {
			this.hydrateTemplateResult(value as CompiledTemplateResult)
			this.hydrateNodes = undefined
		}
		else if (newContentType === SlotContentType.TemplateResultList) {
			this.hydrateTemplateResultList(value as CompiledTemplateResult[])
			this.hydrateNodes = undefined
		}
		else if (newContentType === SlotContentType.Text) {
			this.hydrateText(value)
			this.hydrateNodes = undefined
		}
		else if (newContentType === SlotContentType.Node) {
			this.hydrateNode(value as ChildNode)
			this.hydrateNodes = undefined
		}
		else if (newContentType === SlotContentType.Promise) {
			this.updatePromise(value as Promise<PrimitiveRenderResult>)
		}
		else {
			for (let i = this.hydrateNodes!.length - 1; i >= 0; i--) {
				this.hydrateNodes![i].remove()
			}
			
			this.hydrateNodes = undefined
		}
	}

	/** Identify content type by value. */
	private identifyContentType(value: unknown): SlotContentType | null {
		if (value === null || value === undefined) {
			return null
		}
		else if (value instanceof CompiledTemplateResult) {
			return SlotContentType.TemplateResult
		}
		else if (Array.isArray(value)) {
			return SlotContentType.TemplateResultList
		}
		else if (value instanceof Node) {
			return SlotContentType.Node
		}
		else if (value instanceof Promise) {
			return SlotContentType.Promise
		}
		else {
			return SlotContentType.Text
		}
	}

	/** 
	 * Clear current content, reset content and content type.
	 * When new content type is promise, persist old contents with
	 * only disconnecting them.
	 */
	private clearContent() {
		if (!this.content) {
			return
		}

		if (this.contentType === SlotContentType.TemplateResult
			|| this.contentType === SlotContentType.Text
			|| this.contentType === SlotContentType.Node
		) {
			this.removeTemplate(this.content as Template)
		}
		else if (this.contentType === SlotContentType.TemplateResultList) {
			let ts = this.content as Template[]

			for (let i = 0; i < ts.length; i++) {
				let t = ts[i]
				this.removeTemplate(t)
			}
		}

		this.content = null
		this.contentType = null
	}

	/** Update from a template result. */
	private updateTemplateResult(tr: CompiledTemplateResult) {
		let oldT = this.content as Template | null
		if (oldT && oldT.canUpdateBy(tr)) {
			oldT.update(tr.values)
		}
		else {
			if (oldT) {
				this.removeTemplate(oldT)
			}

			let newT = tr.maker.make(tr.context)
			newT.insertNodesBefore(this.endOuterPosition)
			newT.update(tr.values)

			if (this.connectedState === PartConnectedState.Connected) {
				newT.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
			}
			
			this.content = newT
		}
	}

	/** Hydrate from a template result. */
	private hydrateTemplateResult(tr: CompiledTemplateResult) {
		let newT = tr.maker.make(tr.context, this.hydrateNodes!)
		newT.hydrateNodesBefore(this.endOuterPosition)
		newT.update(tr.values)

		if (this.connectedState === PartConnectedState.Connected) {
			newT.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
		}
		
		this.content = newT
	}

	/** Update from a template result list. */
	private updateTemplateResultList(trs: CompiledTemplateResult[]) {
		if (IN_DEV && trs.some(result => !(result instanceof CompiledTemplateResult))) {
			throw new Error('List content must contain only TemplateResult instances.')
		}

		this.listOperations ??= {
			replace: (result, _old, before) => {
				let template = result.maker.make(result.context)
				this.insertTemplate(template, before ?? null)

				try {
					template.update(result.values)
					if (this.connectedState === PartConnectedState.Connected) {
						template.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
					}
				}
				catch (error) {
					this.removeTemplate(template)
					throw error
				}
				return template
			},
			remove: template => this.removeTemplate(template),
		}

		this.content = updateTemplateResultList(this.content as Template[] ?? [], trs, this.listOperations)
	}

	/** Update from a template result list. */
	private hydrateTemplateResultList(results: CompiledTemplateResult[]) {
		let content: Template[] = []
		let splitter = new HydrateNodesSplitter(this.hydrateNodes!)

		// Update shared part.
		for (let i = 0; i < results.length; i++) {
			let result = results[i]
			let nodes = splitter.split(result)
			let newT = result.maker.make(result.context, nodes)

			if (nodes) {
				newT.hydrateNodesBefore(this.endOuterPosition)
			}
			else {
				this.insertTemplate(newT, null)
			}

			newT.update(result.values)

			if (this.connectedState === PartConnectedState.Connected) {
				newT.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
			}

			content[i] = newT
		}

		splitter.clear()
		this.content = content
	}

	/** Insert a template before another one, or before slot end position. */
	private insertTemplate(t: Template, nextT: Template | null) {
		let position = nextT?.startInnerPosition ?? this.endOuterPosition
		t.insertNodesBefore(position)
	}

	/** Remove a template. */
	private removeTemplate(t: Template) {
		t.recycleNodes()
	}

	/** Update from a text-like value. */
	private updateText(value: unknown) {
		let text = value === null || value === undefined ? '' : String(value)
		let t = this.content as Template<[string]> | null

		if (!t) {
			t = TextTemplateMaker.make(null)
			t.insertNodesBefore(this.endOuterPosition)
		}

		t.update([text])
		this.content = t as Template<string[]>
	}

	/** Hydrate from a text-like value. */
	private hydrateText(value: unknown) {
		let text = value === null || value === undefined ? '' : String(value)
		let t = TextTemplateMaker.make(null, this.hydrateNodes!) as Template<string[]>

		t.hydrateNodesBefore(this.endOuterPosition)
		t.update([text])

		this.content = t
	}

	/** Update from a node. */
	private updateNode(node: ChildNode | null) {
		let t = this.content as Template<ChildNode[]> | null

		if (node) {
			if (!t) {
				t = this.content = NodeTemplateMaker.make(null)
				t.insertNodesBefore(this.endOuterPosition)
			}

			t.update([node])
		}
		else {
			if (t) {
				t.update([])
			}
		}
	}

	/** Hydrate from a node. */
	private hydrateNode(node: ChildNode | null) {
		for (let i = this.hydrateNodes!.length - 1; i >= 0; i--) {
			this.hydrateNodes![i].remove()
		}
		
		this.updateNode(node)
	}

	/** 
	 * Update external template manually without comparing template maker.
	 * Use this when template is been managed and cached outside.
	 * Note it will still connect target template if needed.
	 */
	updateExternalTemplate(newT: Template | null, values: any[]) {
		let oldT = this.content as Template | null

		if (oldT === newT) {
			if (newT) {
				newT.update(values)
			}
		}
		else {
			if (oldT) {
				this.removeTemplate(oldT)
			}

			if (newT) {
				newT.insertNodesBefore(this.endOuterPosition)
				newT.update(values!)

				if (this.connectedState === PartConnectedState.Connected) {
					newT.afterConnectCallback(PartCallbackParameterMask.FromOwnStateChange | PartCallbackParameterMask.AsDirectNode)
				}
			}

			this.contentType = newT ? SlotContentType.TemplateResult : null
			this.content = newT
		}
	}

	/** 
	 * Update external template list manually without comparing template maker.
	 * Use this when template list is been managed and cached outside.
	 * Note it will not connect target template list.
	 */
	updateExternalTemplateList(list: Template[]) {
		this.contentType = SlotContentType.TemplateResultList
		this.content = list
	}
}
