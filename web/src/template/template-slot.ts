import {SlotPosition, SlotEndOuterPositionType} from './slot-position'
import {Template} from './template'
import {CompiledTemplateResult} from './template-result-compiled'
import {NodeTemplateMaker, TextTemplateMaker} from './template-makers'
import {TemplateMaker} from './template-maker'
import {HydrateNodesSplitter} from './hydration-splitter'
import {PrimitiveRenderResult} from '../component'
import {AwaitBlock, DIRECT_PART_CHANGE, IN_DEV, SlotContentType, TemplateListOperations, updateTemplateResultList, Part, PartCallbackParameterMask, PartConnectedState} from 'lupos'


/** Represents a dynamic DOM range with an optional content type supplied by the compiler. */
export class TemplateSlot<T extends SlotContentType | null = SlotContentType | null> implements Part {

	/** The connection state shared by the slot's active templates. */
	connectedState: PartConnectedState = PartConnectedState.Disconnected

	/** The pending leave for the current disconnection. Reconnecting invalidates it. */
	private pendingDisconnect?: Promise<void>

	/** The boundary immediately after the slot's DOM range. */
	readonly endOuterPosition: SlotPosition<SlotEndOuterPositionType>

	/** A promise's resolved content can have a different type from its compiler hint. */
	private contentType: SlotContentType | null = null

	/** The compiler's hint for synchronous values. */
	readonly knownContentType: T | null

	/** The initial DOM nodes available for hydration. */
	private hydrateNodes: ArrayLike<ChildNode> | undefined

	/** The currently displayed template or list. */
	private content: Template | Template[] | null = null

	/** The pending promise handler, allocated on the first asynchronous value. */
	declare private request?: AwaitBlock<PrimitiveRenderResult>

	/** The replacement callbacks shared by successive list updates. */
	declare private listOperations?: TemplateListOperations<Template, CompiledTemplateResult>

	constructor(
		endOuterPosition: SlotPosition<SlotEndOuterPositionType>,
		knownType: T | null = null,
		hydrateNodes: ArrayLike<ChildNode> | undefined = undefined
	) {
		this.endOuterPosition = endOuterPosition
		this.knownContentType = knownType
		this.hydrateNodes = hydrateNodes
	}

	/** Creates a template using this slot's hydration nodes once. */
	makeTemplate(maker: TemplateMaker, context: any): Template {
		return maker.make(context, this.takeHydrateNodes())
	}

	/** Transfers the initial DOM nodes to the owner of the first render. */
	takeHydrateNodes(): ArrayLike<ChildNode> | undefined {
		let nodes = this.hydrateNodes
		this.hydrateNodes = undefined
		return nodes
	}

	/** Connects the retained content and resumes any pending request. */
	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		if (this.connectedState === PartConnectedState.Connected) {
			return
		}

		this.pendingDisconnect = undefined
		this.connectedState = PartConnectedState.Connected
		this.request?.connect()

		if (!this.content) {
			return
		}

		if (this.contentType === SlotContentType.TemplateResultList) {
			this.connectList(param)
		}
		else if (this.contentType === SlotContentType.TemplateResult) {
			(this.content as Template).afterConnectCallback(param)
		}
	}

	/** Connects new or moved entries until a callback disconnects the slot. */
	private connectList(param: PartCallbackParameterMask | 0, previous?: Template[] | null) {
		let list = this.content as Template[]

		for (let i = 0; i < list.length; i++) {
			if (this.connectedState !== PartConnectedState.Connected) {
				break
			}

			if (list[i] !== previous?.[i]) {
				list[i].afterConnectCallback(param)
			}
		}
	}

	/** Disconnects templates and tracks the current leave across reconnections. */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void {
		if (this.connectedState === PartConnectedState.Disconnected) {
			return
		}

		this.request?.disconnect()
		let pending: Promise<void> | void = undefined

		if (this.contentType === SlotContentType.TemplateResult) {
			pending = (this.content as Template).beforeDisconnectCallback(param)
		}
		else if (this.contentType === SlotContentType.TemplateResultList && this.content) {
			pending = this.disconnectList(param)
		}

		if (pending) {
			return this.waitForDisconnect(pending)
		}

		this.connectedState = PartConnectedState.Disconnected
	}

	/** Finishes only the current leave when a slot reconnects during a transition. */
	private waitForDisconnect(promise: Promise<void>) {
		this.pendingDisconnect = promise
		this.connectedState = PartConnectedState.Disconnecting

		let finish = () => {
			if (this.pendingDisconnect === promise) {
				this.pendingDisconnect = undefined
				this.connectedState = PartConnectedState.Disconnected
			}
		}

		promise.then(finish, finish)
		return promise
	}

	/** Waits for every asynchronous leave in the current list. */
	private disconnectList(param: PartCallbackParameterMask | 0) {
		let first: Promise<void> | undefined
		let pending: Promise<void>[] | undefined

		for (let template of this.content as Template[]) {
			let promise = template.beforeDisconnectCallback(param)
			if (promise) {
				if (first) {
					(pending ??= [first]).push(promise)
				}
				else {
					first = promise
				}
			}
		}

		return pending ? Promise.all(pending).then(() => {}) : first
	}

	/** Whether the slot has rendered content. */
	hasContent(): boolean {
		return this.content !== null
	}

	/** Updates the slot using the compiler hint or the supplied value's type. */
	update(value: unknown) {
		let type = value == null ? null : this.knownContentType ?? this.identifyContentType(value)
		if (type !== SlotContentType.Promise) {
			this.request?.dispose()
		}

		this.applyContent(value, type)
	}

	/** Retains the previous nodes until their replacement promise settles. */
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
			this.updateAwait(value as Promise<PrimitiveRenderResult>)
		}
	}

	/** Displays a deferred fallback and keeps the previous content when none is specified. */
	updateAwait(promise: Promise<PrimitiveRenderResult>, pending: CompiledTemplateResult | null = null) {
		this.request ??= new AwaitBlock<PrimitiveRenderResult>(
			value => this.applyContent(value, this.identifyContentType(value)),
			error => {
				this.applyContent(null, null)
				console.warn(error)
			}
		)

		this.request.render(promise, this.connectedState === PartConnectedState.Connected, pending ?? undefined)
	}

	/** Reuses the initial DOM nodes when the first synchronous content is available. */
	hydrate(value: unknown, newContentType: SlotContentType | null) {
		if (newContentType === SlotContentType.Promise) {
			this.updateAwait(value as Promise<PrimitiveRenderResult>)
			return
		}

		let nodes = this.takeHydrateNodes()!

		if (newContentType === SlotContentType.TemplateResult) {
			let result = value as CompiledTemplateResult
			let template = result.maker.make(result.context, nodes)
			template.hydrateNodesBefore(this.endOuterPosition)
			this.content = template
			this.updateTemplate(template, result.values)
		}
		else if (newContentType === SlotContentType.TemplateResultList) {
			this.$hydrateTemplateResultList(value as CompiledTemplateResult[], nodes)
		}
		else if (newContentType === SlotContentType.Text) {
			this.updateText(value, nodes)
		}
		else {
			for (let i = nodes.length - 1; i >= 0; i--) {
				nodes[i].remove()
			}

			if (newContentType === SlotContentType.Node) {
				this.updateNode(value as ChildNode)
			}
		}
	}

	/** Returns the content type of a value without a compiler hint. */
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

	/** Removes the active content when the slot changes type. */
	private clearContent() {
		if (Array.isArray(this.content)) {
			for (let template of this.content) {
				template.$recycleNodes()
			}
		}
		else if (this.content) {
			this.content.$recycleNodes()
		}

		this.content = null
		this.contentType = null
	}

	/** Reuses the instance when the template site and receiver match. */
	private updateTemplateResult(result: CompiledTemplateResult) {
		let current = this.content as Template | null
		if (current?.canUpdateBy(result)) {
			current.update(result.values)
		}
		else {
			this.updateExternalTemplate(result.maker.make(result.context), result.values)
		}
	}

	/** Updates a positional list and connects replacements after the list is complete. */
	private updateTemplateResultList(results: CompiledTemplateResult[]) {
		if (IN_DEV && results.some(result => !(result instanceof CompiledTemplateResult))) {
			throw new Error('List content must contain only TemplateResult instances.')
		}

		this.listOperations ??= {
			replace: (result, _old, before) => {
				let template = result.maker.make(result.context)
				template.insertNodesBefore(before?.startInnerPosition ?? this.endOuterPosition)

				try {
					template.update(result.values)
				}
				catch (error) {
					template.$recycleNodes()
					throw error
				}
				return template
			},
			remove: template => template.$recycleNodes(),
		}

		let list = updateTemplateResultList(this.content as Template[] ?? [], results, this.listOperations)
		if (list !== this.content) {
			this.updateExternalTemplateList(list, true)
		}
	}

	/**
	 * Matches a positional or keyed list to its server-rendered nodes.
	 * Inserts missing entries and removes any unused nodes.
	 * @internal
	 */
	$hydrateTemplateResultList(results: CompiledTemplateResult[], nodes: ArrayLike<ChildNode>) {
		let content: Template[] = []
		let splitter = new HydrateNodesSplitter(nodes)

		for (let result of results) {
			let existing = splitter.split(result)
			let template = result.maker.make(result.context, existing)

			if (existing) {
				template.hydrateNodesBefore(this.endOuterPosition)
			}
			else {
				template.insertNodesBefore(this.endOuterPosition)
			}

			template.update(result.values)
			content.push(template)
		}

		splitter.clear()
		this.updateExternalTemplateList(content, true)
		return content
	}

	/** Applies the initial inputs before connecting a newly placed template. */
	private updateTemplate(template: Template, values: any[]) {
		template.update(values)

		if (this.connectedState === PartConnectedState.Connected) {
			template.afterConnectCallback(DIRECT_PART_CHANGE)
		}
	}

	/** Reuses a text node for successive scalar values. */
	private updateText(value: unknown, nodes?: ArrayLike<ChildNode>) {
		let template = this.content as Template<string[]> | null
		if (!template) {
			template = TextTemplateMaker.make(null, nodes)

			if (nodes) {
				template.hydrateNodesBefore(this.endOuterPosition)
			}
			else {
				template.insertNodesBefore(this.endOuterPosition)
			}

			this.content = template
		}

		template.update([String(value)])
	}

	/** Places a caller-supplied node at the slot's boundary. */
	private updateNode(node: ChildNode) {
		let template = this.content as Template<ChildNode[]> | null
		if (!template) {
			template = this.content = NodeTemplateMaker.make(null)
			template.insertNodesBefore(this.endOuterPosition)
		}

		template.update([node])
	}

	/** Displays a template owned by a cached block or a dynamic component. */
	updateExternalTemplate(template: Template | null, values: any[]) {
		let current = this.content as Template | null
		if (current === template) {
			template?.update(values)
		}
		else {
			if (current) {
				current.$recycleNodes()
			}

			this.contentType = template ? SlotContentType.TemplateResult : null
			this.content = template
			
			if (template) {
				template.insertNodesBefore(this.endOuterPosition)
				this.updateTemplate(template, values)
			}
		}
	}

	/**
	 * Publishes the complete list before any callback can disconnect it.
	 * External callers may supply entries that are already connected.
	 */
	updateExternalTemplateList(list: Template[], connect = false) {
		let previous = this.content as Template[] | null
		this.contentType = SlotContentType.TemplateResultList
		this.content = list

		if (connect && this.connectedState === PartConnectedState.Connected) {
			this.connectList(DIRECT_PART_CHANGE, previous)
		}
	}
}
