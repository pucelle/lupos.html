import {getIncrementalId, PartCallbackParameterMask, UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect, vi} from 'vitest'


describe('Test Await Block', () => {

	/** Render an await block with fallback content. */
	let render = (promise: Promise<lupos.RenderResult>) => {
		return lupos.html`
			<lu:await ${promise}>Pending</lu:await>
		`
	}

	/** Make a connected root slot and its container. */
	let makeConnectedSlot = () => {
		let container = document.createElement('div')
		let slot = new lupos.TemplateSlot<null>(new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, container), null)
		slot.afterConnectCallback(PartCallbackParameterMask.AsDirectNode)

		return {container, slot}
	}


	it('discards a settled branch before creating its content when the parent clears it', async () => {
		let {container, slot} = makeConnectedSlot()
		let parent = {
			iid: getIncrementalId(),
			willUpdate: () => UpdateQueue.enqueue(parent),
			update: () => slot.update(null),
		}
		let result = new lupos.CompiledTemplateResult(lupos.TextTemplateMaker, ['obsolete'], null)
		let make = vi.spyOn(result.maker, 'make')
		try {
			slot.update(render(Promise.resolve(result)))
			parent.willUpdate()
			await UpdateQueue.untilComplete()
			expect(make).not.toHaveBeenCalled()
			expect(container.textContent).toBe('')
		}
		finally {
			make.mockRestore()
		}
	})

	it('renders fallback content while waiting', async () => {
		let {container, slot} = makeConnectedSlot()

		let resolve: (value: lupos.RenderResult) => void
		let promise = new Promise<lupos.RenderResult>((r) => {
			resolve = r
		})

		slot.update(render(promise))
		expect(container.textContent).toEqual('')

		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Pending')

		resolve!(lupos.html`Then`)
		await Promise.resolve()
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Then')
	})


	it('skips fallback content when promise resolves quickly', async () => {
		let {container, slot} = makeConnectedSlot()

		slot.update(render(Promise.resolve(lupos.html`Resolved`)))
		expect(container.textContent).toEqual('')

		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Resolved')
	})


	it('ignores superseded promise results', async () => {
		let {container, slot} = makeConnectedSlot()

		let resolveFirst: (value: lupos.RenderResult) => void
		let firstPromise = new Promise<lupos.RenderResult>((resolve) => {
			resolveFirst = resolve
		})

		let resolveSecond: (value: lupos.RenderResult) => void
		let secondPromise = new Promise<lupos.RenderResult>((resolve) => {
			resolveSecond = resolve
		})

		slot.update(render(firstPromise))
		slot.update(render(secondPromise))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Pending')

		resolveFirst!(lupos.html`First`)
		await Promise.resolve()
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Pending')

		resolveSecond!(lupos.html`Second`)
		await Promise.resolve()
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Second')
	})


	it('does not render resolved content after disconnect', async () => {
		let {container, slot} = makeConnectedSlot()

		let resolve: (value: lupos.RenderResult) => void
		let promise = new Promise<lupos.RenderResult>((r) => {
			resolve = r
		})

		slot.update(render(promise))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Pending')

		await slot.beforeDisconnectCallback(PartCallbackParameterMask.AsDirectNode)
		resolve!(lupos.html`Resolved`)
		await Promise.resolve()
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Pending')
	})


	it('applies a disconnected resolution when the same branch returns', async () => {
		let {container, slot} = makeConnectedSlot()
		let source = Promise.withResolvers<string>()
		slot.update(render(source.promise))
		await UpdateQueue.untilComplete()
		await slot.beforeDisconnectCallback(PartCallbackParameterMask.AsDirectNode)
		source.resolve('Ready')
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('Pending')

		slot.afterConnectCallback(PartCallbackParameterMask.AsDirectNode)
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('Ready')
	})

	it('refreshes pending inputs and clears them on rejection', async () => {
		let {container, slot} = makeConnectedSlot()
		let source = Promise.withResolvers<string>()
		let view = (label: string) => lupos.html`<lu:await ${source.promise}>${label}</lu:await>`
		slot.update(view('first'))
		await UpdateQueue.untilComplete()
		slot.update(view('second'))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('second')

		let warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			source.reject('failure')
			await Promise.resolve()
			expect(container.textContent).toBe('second')
			expect(warn).not.toHaveBeenCalled()

			await UpdateQueue.untilComplete()
			expect(container.textContent).toBe('')
			expect(warn).toHaveBeenCalledExactlyOnceWith('failure')
		}
		finally {
			warn.mockRestore()
		}
	})

	it('keeps a settled result when the same promise is rendered again', async () => {
		let {container, slot} = makeConnectedSlot()
		let promise = Promise.resolve('Ready')
		slot.update(render(promise))
		await UpdateQueue.untilComplete()
		let node = container.firstChild

		slot.update(render(promise))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('Ready')
		expect(container.firstChild).toBe(node)
	})

	it('supports awaiting without fallback content', async () => {
		let renderWithoutFallback = (promise: Promise<lupos.RenderResult>) => {
			return lupos.html`<lu:await ${promise}></lu:await>`
		}

		let {container, slot} = makeConnectedSlot()

		let resolve: (value: lupos.RenderResult) => void
		let promise = new Promise<lupos.RenderResult>((r) => {
			resolve = r
		})

		slot.update(renderWithoutFallback(promise))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('')

		resolve!(lupos.html`Resolved`)
		await Promise.resolve()
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('Resolved')
	})
})
