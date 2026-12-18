import {CacheBlock as SharedCacheBlock} from 'lupos'
import type {CompiledTemplateResult, Template} from '../template'


/** Retain HTML branches by maker and original receiver. */
export const CacheBlock = SharedCacheBlock<CompiledTemplateResult, Template>
export type CacheBlock = SharedCacheBlock<CompiledTemplateResult, Template>
