import {KeyedBlock as SharedKeyedBlock, CacheableKeyedBlock as SharedCacheableKeyedBlock, WeakCacheableKeyedBlock as SharedWeakCacheableKeyedBlock} from 'lupos'
import type {CompiledTemplateResult, Template} from '../template'


/** Keep only the current HTML template. */
export const KeyedBlock = SharedKeyedBlock<CompiledTemplateResult, Template>
export type KeyedBlock = SharedKeyedBlock<CompiledTemplateResult, Template>


/** Retain HTML templates by explicit key. */
export const CacheableKeyedBlock = SharedCacheableKeyedBlock<CompiledTemplateResult, Template>
export type CacheableKeyedBlock = SharedCacheableKeyedBlock<CompiledTemplateResult, Template>


/** Allow unused object keys and their HTML templates to be collected. */
export const WeakCacheableKeyedBlock = SharedWeakCacheableKeyedBlock<CompiledTemplateResult, Template>
export type WeakCacheableKeyedBlock = SharedWeakCacheableKeyedBlock<CompiledTemplateResult, Template>
