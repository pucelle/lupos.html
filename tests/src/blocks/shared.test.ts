import {describe, it, expect} from 'vitest'
import {
	CacheBlock as SharedCacheBlock, CacheableKeyedBlock as SharedCacheableKeyedBlock,
	KeyedBlock as SharedKeyedBlock, WeakCacheableKeyedBlock as SharedWeakCacheableKeyedBlock,
	SlotContentType, UpdateQueue,
} from 'lupos'
import {
	CacheBlock, CacheableKeyedBlock, KeyedBlock, WeakCacheableKeyedBlock, CompiledTemplateResult,
	SlotPosition, SlotPositionType, TemplateSlot, TextTemplateMaker,
} from 'lupos.html'


describe('HTML host for shared templates', () => {
	it('specializes the common constructors without creating new runtime classes', () => {
		expect(CacheBlock).toBe(SharedCacheBlock)
		expect(KeyedBlock).toBe(SharedKeyedBlock)
		expect(CacheableKeyedBlock).toBe(SharedCacheableKeyedBlock)
		expect(WeakCacheableKeyedBlock).toBe(SharedWeakCacheableKeyedBlock)
	})

	it('keeps cached nodes for the same receiver and replaces them for a new receiver', () => {
		let el = document.createElement('div')
		let position = new SlotPosition<SlotPositionType.AfterContent>(SlotPositionType.AfterContent, el)
		let slot = new TemplateSlot(position)
		let block: CacheBlock = new CacheBlock(slot)
		let owner = {}
		block.update(new CompiledTemplateResult(TextTemplateMaker, ['a'], owner))
		let first = el.firstChild
		block.update(null)
		expect(el.firstChild).toBeNull()
		block.update(new CompiledTemplateResult(TextTemplateMaker, ['b'], owner))
		expect(el.firstChild).toBe(first)
		expect(el.textContent).toBe('b')
		block.update(new CompiledTemplateResult(TextTemplateMaker, ['c'], {}))
		expect(el.firstChild).not.toBe(first)
		expect(el.textContent).toBe('c')
	})

	it('dispatches resolved values independently of their promise hint across reconnects', async () => {
		let el = document.createElement('div')
		let position = new SlotPosition<SlotPositionType.AfterContent>(SlotPositionType.AfterContent, el)
		let slot = new TemplateSlot(position, SlotContentType.Promise)
		slot.afterConnectCallback(0)
		slot.update(Promise.resolve('stale'))
		slot.update(Promise.resolve('first'))
		await Promise.resolve()
		expect(el.textContent).toBe('')
		await UpdateQueue.untilComplete()
		expect(el.textContent).toBe('first')
		slot.update(Promise.resolve(document.createElement('span')))
		slot.beforeDisconnectCallback(0)
		await Promise.resolve()
		expect(el.textContent).toBe('first')
		slot.afterConnectCallback(0)
		expect(el.textContent).toBe('first')
		await UpdateQueue.untilComplete()
		expect(el.firstElementChild?.localName).toBe('span')
		expect(el.textContent).toBe('')
		slot.update(null)
		expect(el.childNodes).toHaveLength(0)
	})
})
