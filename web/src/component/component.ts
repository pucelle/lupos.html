import {ContextVariableConstructor, EventFirer, UpdateQueue, runTracked, Updatable, promisify, untrack, trackGet, trackSet, IN_DEV, getIncrementalId, Observed, SlotContentType, getComponentSlotParameter, Part, PartCallbackParameterMask} from 'lupos'
import {TemplateStyle} from './style'
import {addElementComponentMap, deleteElementComponentMap, completeHydration, getComponentByElement, needsHydrateFrom, getComponentHydrationHash} from './from-element'
import {TemplateSlot, SlotPosition, SlotPositionType, CompiledTemplateResult} from '../template'
import {ComponentConstructor, RenderResult} from './types'
import {EMPTY_SLOT_PART, SlotRange} from '../template/slot-range'
import {deleteContextVariables, getContextVariableDeclared, setContextVariable} from './context-variable'
import {IN_SSR} from '../ssr'


export interface ComponentEvents {

	/** 
	 * After component's element was inserted into document,
	 * and component itself has been assigned properties.
	 * Component hasn't updated, but have been enqueued to update.
	 * Will be dispatched every time the component's element entered into document.
	 * 
	 * You may assign some more properties or register events here.
	 */
	'connected': () => void

	/** 
	 * After component's element will soon be removed from document.
	 * Will be dispatched every time the component's element will be removed from document.
	 * 
	 * You may cache some dom properties or release events here.
	 */
	'will-disconnect': () => void

	/** 
	 * After every time the component get updated.
	 * All the data, child nodes, child components are ready.
	 * But child components were not updated.
	 * 
	 * Child components has been referenced, and have accepted data assignments,
	 * You may continue to change properties what will be assigned to child components,
	 * like reading element size, and assign to child components.
	 */
	'updated': () => void
}


/** Components state. */
const enum ComponentStateMask {
	Created = 1 << 1,
	ReadyAlready = 1 << 2,
	Connected = 1 << 3,
	Disconnecting = 1 << 4,
	WillCallConnectCallback = 1 << 5,
	NeedsCompleteHydrate = 1 << 6,
}


/** 
 * Super class of all the components.
 * @typeparam `E`: Event interface in `{eventName: (...args) => void}` format.
 * 
 * Connect Lifecycle:
 *  - Parent `afterConnectCallback`, from element appending to dom, parent connecting, or custom element initializing
 *  - Parent `onCreated` for only once
 *  - Parent `onConnected`
 *  	- Parent watchers, effectors, computers get enqueued
 *  - Parent fires `connected` event
 *  - Parent to be enqueued
 * 	- ----Queue callback
 * 		- See Update Lifecycle below
 *  	- Parent `onReady` for only once
 * 
 * Update Lifecycle:
 *  - Parent watchers, effectors, computers get updated in their declaration order.
 *  - Parent `update` from newly render result, apply data to each child part
 *  	- Enqueue Child1 watchers, effectors, computers
 * 		- Enqueue Child1 to update.
 * 		- Enqueue Child2 watchers, effectors, computers
 * 		- Enqueue Child2 to update.
 *  - Projected descendants connect when the receiving template places its slot.
 *  - Parent `onUpdated`
 *  - Parent fires `updated` event
 *  - ----Queue callback
 *  	- Child1 and Child2 watchers, effectors, computers of Child1 and Child2
 *  	- Child1 update like Parent
 *  	- Child2 update like Parent
 * 
 * Disconnect Lifecycle:
 *  - Parent `beforeDisconnectCallback`, from element removing from dom, or parent disconnecting.
 *  - Parent `onWillDisconnect`
 * 		- Parent watchers, effectors, computers get disconnected
 *  - Parent fires `will-disconnect`
 *  - Parent disconnect each child part
 * 		- Each child's disconnect lifecycle works just like parent
 */
export class Component<E = any> extends EventFirer<E & ComponentEvents> implements Part, Updatable, Observed {

	/** 
	 * After a source component connected,
	 * set context variables declared by `@setContext`.
	 * Implemented from `ContextVariableConstructor`.
	 */
	static setContextVariable: ContextVariableConstructor['setContextVariable'] = setContextVariable

	/**
	 * Get source component where declares `@setContext prop`,
	 * from it's descendant component which declares `@useContext prop`.
	 * Implemented from `ContextVariableConstructor`.
	 */
	static getContextVariableDeclared: ContextVariableConstructor['getContextVariableDeclared'] = getContextVariableDeclared

	/** 
	 * After component disconnected,
	 * delete it's context variables.
	 * Implemented from `ContextVariableConstructor`.
	 */
	static deleteContextVariables: ContextVariableConstructor['deleteContextVariables'] = deleteContextVariables

	/** 
	 * Get component instance from an element.
	 * Returned result will be auto-inferred as instance of current constructor, so please ensure they are.
	 * @param element: The element to get component instance at.
	 */
	static from<C extends {new (...args: any): any}>(this: C, element: Element): InstanceType<C> | null {
		return getComponentByElement(element) as any
	}

	/** 
	 * Get closest ancestor element (or self) which is the instance of specified component constructor.
	 * @param element: The element from which to check component instance.
	 * @param searchDepth: Max search depth, default value is `30`.
	 */
	static fromClosest<C extends {new (...args: any): any}>(this: C, element: Element, searchDepth: number = 50): InstanceType<C> | null {
		let el: Element | null = element
		let depth = 0

		while (el) {
			let com = Component.from(el)
			if (com instanceof this) {
				return com as InstanceType<C>
			}
	
			el = el.parentElement

			if (depth >= searchDepth) {
				break
			}

			depth++
		}

		return null
	}

	/**
	 * Provides a global css content, used as styles for current component.
	 * Although it supports dynamic css content, we would suggest using only static css content.
	 */
	static style: TemplateStyle | null = null

	/** Stable declaration identity assigned by the compiler to each component class. */
	declare static readonly HydrationHash?: string

	/** Compiler will add this property after analysis render result. */
	static SlotContentType: SlotContentType | null = null

	/** 
	 * Tells the compiler which tag the component should initialize element with.
	 * You could only `declare static tagName: '...'`, never initialize it.
	 * 
	 * Note for components that may get initialized by `new XXX()` manually,
	 * you should also reset constructor default element parameter.
	 */
	declare static tagName: string


	/** The root element of component. */
	readonly el: HTMLElement

	/** 
	 * Help to identify the creation orders of component,
	 * or for debugging a specified component.
	 * Only for internal usages.
	 */
	readonly iid: number = getIncrementalId()

	/** 
	 * State of current component, byte mask type.
	 * It's higher bits from 7 will be used to cache connect parameter after moving left.
	 */
	protected $stateMask: ComponentStateMask | 0 = 0

	/** Help to patch render result to current element. */
	protected $contentSlot!: TemplateSlot<any>

	/** 
	 * Cache range of rest slot content,
	 * which will be used to fill `<slot />` element the component itself render.
	 */
	protected $restSlotRange: SlotRange | null = null

	constructor(el: HTMLElement = document.createElement('div')) {
		super()
		this.el = el

		// Root and dynamic components may have no compiler-created host.
		let hash = getComponentHydrationHash(new.target)
		if (hash) {
			if (el.getAttribute('com') !== hash) {
				el.setAttribute('com', hash)
			}
		}
		else {
			el.removeAttribute('com')
		}

		// Add the reference, so `:ref` can pick current com before it connected.
		addElementComponentMap(this.el, this)
	}

	/** 
	 * Whether current component was connected into document.
	 * Readonly outside of component.
	 * Note this property is not observable.
	 */
	get connected(): boolean {
		return (this.$stateMask & ComponentStateMask.Connected) > 0
	}

	/** 
	 * Whether current component exit connected state,
	 * but are still waiting transition playing to fully disconnected.
	 * Note this property is not observable.
	 */
	get disconnecting(): boolean {
		return (this.$stateMask & ComponentStateMask.Disconnecting) > 0
	}

	/** 
	 * Check whether current component needs to be hydrated.
	 * Always returns `false` after connected.
	 */
	get needsHydrate(): boolean {
		trackGet(this, 'needsHydrate')
		return needsHydrateFrom(this.el) !== undefined
	}

	afterConnectCallback(this: Component<{}>, param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			return
		}

		let hydrationChildFrom: ChildNode | null | undefined

		if ((this.$stateMask & ComponentStateMask.Created) === 0) {
			this.$stateMask |= ComponentStateMask.Created
			hydrationChildFrom = needsHydrateFrom(this.el)
			this.$contentSlot = this.initContentSlot(hydrationChildFrom)

			this.onCreated()

			if (hydrationChildFrom) {
				this.$stateMask |= ComponentStateMask.NeedsCompleteHydrate
			}
		}
		else {
			addElementComponentMap(this.el, this)
		}

		this.$stateMask |= (ComponentStateMask.Connected | ComponentStateMask.WillCallConnectCallback)
		this.$stateMask &= ~ComponentStateMask.Disconnecting

		// Call connect callback if not yet.
		let contentSlotParam = getComponentSlotParameter(param, this.el.localName === 'slot')
		this.$stateMask |= contentSlotParam << 7

		// Earlier than `onConnected` because may calls `untilUpdated()` there.
		this.willUpdate()

		// After binding `updated` because may bind more `updated` events in `onConnected`.
		this.onConnected()
		this.fire('connected')
	}

	beforeDisconnectCallback(this: Component<{}>, param: PartCallbackParameterMask | 0): Promise<void> | void {
		let connected = this.connected
		let disconnecting = this.disconnecting

		// Not connected means already disconnected or disconnecting.
		let fullyDisconnected = !connected && !disconnecting
		if (fullyDisconnected) {
			return
		}

		if (connected) {
			untrack(this)

			// Must delete, using Element as key will cause it not trigger GC.
			deleteElementComponentMap(this.el)

			this.onWillDisconnect()
			this.fire('will-disconnect')
			
			this.$stateMask &= ~ComponentStateMask.Connected

			// If haven't called connect callback, no need to call disconnect callbacks also.
			if (this.$stateMask & ComponentStateMask.WillCallConnectCallback) {
				this.$stateMask &= ~ComponentStateMask.WillCallConnectCallback
				return
			}
		}

		// The $contentSlot parts also have the slot part, but it misses the disconnect param.
		// Otherwise for directly embed content, which have no `<slot>` at parent component,
		// The rest slot part have no outlet part to disconnect it later.
		let projected = this.$restSlotRange?.part?.release(param)

		let contentParam = getComponentSlotParameter(param, this.el.localName === 'slot')
		let promise = this.$contentSlot.beforeDisconnectCallback(contentParam)
		
		if (projected) {
			promise = promise ? Promise.all([promise, projected]).then(() => {}) : projected
		}

		// When disconnecting, also broadcast it internally to pick up the promises.
		if (disconnecting) {
			return promise
		}

		// Wait for disconnecting.
		else if (promise) {
			this.$stateMask |= ComponentStateMask.Disconnecting

			return promise.then(() => {
				this.$stateMask &= ~ComponentStateMask.Disconnecting
			})
		}
	}

	/** After any tracked data change, enqueue it to update in next animation frame. */
	willUpdate() {
		if (!this.connected) {
			return
		}

		// Component create earlier, update earlier.
		UpdateQueue.enqueue(this)
	}

	/** 
	 * Doing update immediately.
	 * Can be an async function, and can call `untilChildUpdateComplete`
	 * inside to wait for child components update completed.
	 */
	update(this: Component<{}>): void | Promise<void> {
		if (!this.connected) {
			return
		}

		if (IN_DEV) {
			UpdateQueue.$checkUpdateLoop(this)
		}

		this.updateRendering()
		this.handleUpdated()
	}

	/** 
	 * Call connect callbacks if not yet.
	 * Calls `onUpdated`, fires `updated`.
	 * Call ready if not yet.
	 */
	protected handleUpdated(this: Component<{}>) {
		
		// Postpone to connect child after updated.
		// So it keeps consist with normal enqueuing update logic,
		// and and visit child references and modify some before it updates.
		if (this.$stateMask & ComponentStateMask.WillCallConnectCallback) {
			this.$stateMask &= ~ComponentStateMask.WillCallConnectCallback

			// Separate slot param from state mask.
			let contentSlotParam = this.$stateMask >> 7
			this.$stateMask &= 0x7F

			this.$contentSlot.afterConnectCallback(contentSlotParam)

			// Without an outlet the supplied nodes stay directly inside the host.
			let range = this.$restSlotRange
			if (range?.startInnerNode.parentNode === this.el) {
				range.part?.place(this.el)
			}
		}

		this.onUpdated()
		this.fire('updated')

		
		// Complete the hydration.
		if ((this.$stateMask & ComponentStateMask.NeedsCompleteHydrate) > 0) {
			this.$stateMask &= ~ComponentStateMask.NeedsCompleteHydrate
			completeHydration(this.el)
			trackSet(this, 'needsHydrate')
		}

		
		// Call ready if not yet.
		if ((this.$stateMask & ComponentStateMask.ReadyAlready) === 0) {
			this.$stateMask |= ComponentStateMask.ReadyAlready
			this.onReady()
		}
	}

	/** Update and track rendering contents. */
	protected updateRendering() {
		let result: CompiledTemplateResult | CompiledTemplateResult[] | string | null

		try {
			result = runTracked(this, () => this.render()) as typeof result
		}
		catch (err) {
			result = null

			// Print current url when doing SSR.
			if (IN_SSR) {
				console.log(location.href)
			}

			console.warn(err)
		}

		this.$contentSlot.update(result)
	}

	/** 
	 * Return the component's content without changing its connection.
	 * Child class should overwrite this method, normally returns html`...` or a string.
	 * You can choose to not overwrite `render()` to keep it returns `null`,
	 * when you don't want to render any child nodes.
	 */
	protected render(): RenderResult {
		return null
	}

	/** Init `contentSlot`. */
	protected initContentSlot(hydrateFromChild: ChildNode | null | undefined): TemplateSlot {
		let position = new SlotPosition<SlotPositionType.AfterContent>(SlotPositionType.AfterContent, this.el)
		let Com = this.constructor as ComponentConstructor

		// Note here `hydrateNodes` should have at least one element if provided.
		let hydrateNodes: ArrayLike<ChildNode> | undefined

		// If having html attr, means will later setting whole html content, so no need to do hydrating.
		if (hydrateFromChild && !this.el.hasAttribute('html')) {
			let fromIndex = Array.prototype.indexOf.call(this.el.childNodes, hydrateFromChild)

			if (fromIndex <= 0) {
				hydrateNodes = this.el.childNodes
			}
			else {
				hydrateNodes = Array.prototype.slice.call(this.el.childNodes, fromIndex)
			}
		}
	
		return new TemplateSlot(position, Com.SlotContentType, hydrateNodes)
	}
	
	/**
	 * Called when component was connected and all properties were assigned.
	 * All the child nodes are not prepared yet, until `onReady`.
	 * 
	 * You may change properties, visit `el` or parent nodes,
	 * or register some component events here.
	 * 
	 * Fired for only once.
	 */
	protected onCreated() {

		// For localhost debugging.
		if (IN_DEV && !IN_SSR) {
			this.el.setAttribute('com-name', this.constructor.name)
			this.el.setAttribute('iid', String(this.iid))
		}
	}

	/** 
	 * After every time the component get updated.
	 * All the data, child nodes, child components are ready.
	 * But child components were not updated.
	 * 
	 * Child components has been referenced, and have accepted data assignments,
	 * You may continue to change properties what will be assigned to child components,
	 * like reading element size, and assign to child components.
	 */
	protected onUpdated() {}

	/**
	 * Called when component is updated for the first time.
	 * All the data, nodes of current component are ready.
	 * But child components were not updated.
	 *
	 * You can visit all child nodes, and can access and assign
	 * properties to child components by their references.
	 * 
	 * This fires for only once.
	 */
	protected onReady() {}

	/** 
	 * After component's element was inserted into document,
	 * and component itself haven't been updated, but have been enqueued to update.
	 * Will be dispatched every time the component's element entered into document.
	 * 
	 * You may assign some properties or register events here.
	 * 
	 * If you need to register global listeners like `resize` when element exist in document,
	 * or watch non-self properties, you should register them here.
	 * 
	 * If choose to overwrite `onConnected`, Never forget to call `super.onConnected()`.
	 */
	protected onConnected() {}

	/** 
	 * After component's element will soon be removed from document.
	 * Will be dispatched every time the component's element will be removed from document.
	 * 
	 * You may cache some dom properties or release events here.
	 * 
	 * If you need to register global listeners like `resize` when element exist in document,
	 * or watch non-self properties, you should unregister them here.
	 * 
	 * If choose to overwrite `onWillDisconnect`, Never forget to call `super.onWillDisconnect()`.
	 */
	protected onWillDisconnect() {}

	/** 
	 * Calls callback after the component get updated for the next time.
	 * Note you need to ensure current component has been enqueued, or will be enqueued soon.
	 * Note if immediately disconnected, `callback` may never be called.
	 */
	whenUpdated(this: Component<{}>, callback: () => void) {
		UpdateQueue.whenUpdated(this, handler => this.once('updated', handler), callback)
	}

	/** Returns a promise which will be resolved after the component is next time connected. */
	whenConnected(this: Component<{}>, callback: () => void) {
		this.once('connected', callback)
	}

	/** Returns a promise which will be resolved after the component is next time will disconnect. */
	whenWillDisconnect(this: Component<{}>, callback: () => void) {
		this.once('will-disconnect', callback)
	}

	/** 
	 * Returns a promise which will be resolved after the component is next time updated.
	 * Note you need to ensure current component has been enqueued, or will be enqueued soon.
	 * Note if immediately disconnected, this may never be resolved.
	 * 
	 * If want to interpolate data before child component updated,
	 * we would suggest using `whenUpdate(...)`.
	 */
	untilUpdated(this: Component<{}>): Promise<void> {
		return promisify(this.whenUpdated, this)
	}

	/** Returns a promise which will be resolved after the component is next time connected. */
	untilConnected(this: Component<{}>): Promise<void> {
		return promisify(this.whenConnected, this)
	}

	/** Returns a promise which will be resolved after the component is next time will disconnect. */
	untilWillDisconnect(this: Component<{}>): Promise<void> {
		return promisify(this.whenWillDisconnect, this)
	}

	/** 
	 * When a dynamic component is replaced by another,
	 * transfer all the slot contents to it.
	 * For internal usage only.
	 */
	$transferSlotContents(toCom: Component) {
		toCom.$restSlotRange = this.$restSlotRange
		this.$restSlotRange?.moveTo(toCom.el)
	}

	/** 
	 * Set rest slot range from a dynamic component,
	 * which may be used to fill `<slot>` inside current component context.
	 * For internal usage only, and will be called by compiled codes.
	 */
	$setRestSlotRange(slotRange: SlotRange) {
		this.$restSlotRange = slotRange
	}

	/** 
	 * Set rest slot range nodes, which may be used to fill `<slot>` inside current component context.
	 * For internal usage only, and will be called by compiled codes.
	 */
	$setRestSlotRangeNodes(startInnerNode: ChildNode, endInnerNode: ChildNode) {
		this.$restSlotRange = new SlotRange(startInnerNode, endInnerNode)
	}

	/** 
	 * Get the start inner node of rest slot range.
	 * Only for hydration.
	 */
	$getRestSlotStartNode(): ChildNode | undefined {
		return this.$restSlotRange?.startInnerNode
	}

	/** 
	 * Apply rest slot nodes, move them to target slot element.
	 * Use these nodes to fill `<slot />` element that the component itself render.
	 * For internal usage only, and be called by compiled codes.
	 */
	$applyRestSlotNodes(toSlot: HTMLSlotElement): Part {
		let range = this.$restSlotRange
		if (range?.part) {
			return range.part.outlet(toSlot)
		}

		range?.moveTo(toSlot)

		return EMPTY_SLOT_PART
	}

	/** Whether has some real content rendered. */
	hasContentRendered(): boolean {
		return this.$contentSlot && this.$contentSlot.hasContent()
	}

	/** Append current element into a container, and do connect.
	 * If `canPlayEnterTransition` is specified as `true`, which is also default action,
	 * will play enter transition after appended.
	 */
	appendTo(container: Element, canPlayEnterTransition: boolean = true) {
		container.append(this.el)
		
		// It's common that some popups initialized in a container,
		// and append to body after ready.
		if (!this.connected && document.contains(this.el)) {
			let mask = PartCallbackParameterMask.AsDirectNode

			if (!canPlayEnterTransition) {
				mask |= PartCallbackParameterMask.MoveImmediately
			}
			
			this.afterConnectCallback(mask)
		}
	}

	/** 
	 * Insert current element before an element, and do connect.
	 * If `canPlayEnterTransition` is specified as `true`, which is also default action,
	 * will play enter transition after inserted.
	 */
	insertBefore(sibling: Element, canPlayEnterTransition: boolean = true) {
		if (this.connected) {
			this.remove()
		}

		sibling.before(this.el)

		if (document.contains(this.el)) {
			let mask = PartCallbackParameterMask.AsDirectNode

			if (!canPlayEnterTransition) {
				mask |= PartCallbackParameterMask.MoveImmediately
			}

			this.afterConnectCallback(mask)
		}
	}

	/** 
	 * Insert current element after an element, and do connect.
	 * If `canPlayEnterTransition` is specified as `true`, which is also default action,
	 * will play enter transition after inserted.
	 */
	insertAfter(sibling: Element, canPlayEnterTransition: boolean = true) {
		if (this.connected) {
			this.remove()
		}

		sibling.after(this.el)

		if (document.contains(this.el)) {
			let mask = PartCallbackParameterMask.AsDirectNode

			if (!canPlayEnterTransition) {
				mask |= PartCallbackParameterMask.MoveImmediately
			}

			this.afterConnectCallback(mask)
		}
	}

	/** 
	 * Remove or will remove element from document.
	 * By default it disconnect immediately and will not play any leave transition,
	 * except `canPlayLeaveTransition` specified as `true`.
	 * 
	 * `remove` process with transitions may failed if immediately appended again,
	 * in this scenario leave transitions will be stopped,
	 * can visit `connected` to know whether remove successfully.
	 */
	remove(canPlayLeaveTransition: boolean = false): Promise<void> | void {
		if (this.connected || this.disconnecting) {
			let param: PartCallbackParameterMask = PartCallbackParameterMask.AsDirectNode
			if (!canPlayLeaveTransition) {
				param |= PartCallbackParameterMask.MoveImmediately
			}

			let promiseMay = this.beforeDisconnectCallback(param)

			// Wait for disconnect promise, then remove node.
			if (promiseMay) {
				return promiseMay.then(() => {
					if (!this.connected) {
						this.el.remove()
					}
				})
			}
		}

		this.el.remove()
	}

	/** 
	 * Connect current component manually even it's not in document,
	 * and also wait for component to get updated.
	 * Note that element not truly in document recently, so measuring not working.
	 * 
	 * By default it connect immediately and will play enter transition,
	 * except `canPlayEnterTransition` specified as `false`.
	 * 
	 * Skip and return `true` if already connected.
	 * Returns `false` if get disconnected before updated.
	 * 
	 * When calls it in sync mode, you should safely visit element and properties.
	 * When await it in async mode, you should safely visit child components.
	 */
	async connectManually(this: Component, canPlayEnterTransition: boolean = true): Promise<boolean> {
		if (this.connected) {
			return true
		}

		let param: PartCallbackParameterMask = PartCallbackParameterMask.AsDirectNode
		if (!canPlayEnterTransition) {
			param |= PartCallbackParameterMask.MoveImmediately
		}

		this.afterConnectCallback(param)

		await Promise.race([this.untilUpdated(), this.untilWillDisconnect()])
		return this.connected
	}
}
