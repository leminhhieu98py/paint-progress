import type { DocContent } from '../../domain/vattu/imports/types'
import { VtFileError } from './xlsx'

/**
 * Reads a purchase-request document (PDX-1, Q19) into paragraphs and tables
 * for `domain/vattu/imports/pdx.ts`. Two formats are read, both in the
 * browser: a .docx (a zip read with jszip, imported dynamically) and Word
 * XML -- a .doc or .xml that is really one flat XML package (`pkg:package`),
 * which is what Linh's sample is. In both, the main document is the
 * officeDocument target of `_rels/.rels` (else `word/document.xml`). A
 * binary .doc of Word 97-2003 cannot be read and says so.
 */

export type { DocContent }

export const PDX_MAX_BYTES = 10 * 1024 * 1024

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const PKG_NS = 'http://schemas.microsoft.com/office/2006/xmlPackage'
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const DEFAULT_MAIN = 'word/document.xml'
const UNREADABLE = 'Không đọc được file Word. Hãy chọn file .docx'

/** Elements that only wrap content (content controls, custom XML, smart tags): their children count as the parent's. */
const WRAPPERS = new Set(['sdt', 'sdtContent', 'customXml', 'smartTag'])

function isW(el: Element, name: string): boolean {
  return el.namespaceURI === W_NS && el.localName === name
}

/** The children of `el`, looking through wrapper elements. */
function* children(el: Element): Generator<Element> {
  for (const child of Array.from(el.children)) {
    if (child.namespaceURI === W_NS && WRAPPERS.has(child.localName)) {
      if (child.localName === 'sdt') {
        for (const c of Array.from(child.children)) if (isW(c, 'sdtContent')) yield* children(c)
      } else yield* children(child)
    } else yield child
  }
}

/** A paragraph's text: its runs' text, a tab or line break as a space; NFC (Linh's sample is partly decomposed). */
function paragraphText(p: Element): string {
  let out = ''
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (child.namespaceURI !== W_NS) continue
      if (child.localName === 't') out += child.textContent ?? ''
      else if (child.localName === 'tab' || child.localName === 'br' || child.localName === 'cr') out += ' '
      else walk(child)
    }
  }
  walk(p)
  return out.normalize('NFC')
}

function readTable(tbl: Element, out: DocContent): void {
  const table: string[][] = []
  // Reserved first, so a nested table lands after the table that holds it.
  out.tables.push(table)
  for (const tr of children(tbl)) {
    if (!isW(tr, 'tr')) continue
    const cells: string[] = []
    for (const tc of children(tr)) {
      if (!isW(tc, 'tc')) continue
      const texts: string[] = []
      for (const el of children(tc)) {
        if (isW(el, 'p')) texts.push(paragraphText(el))
        else if (isW(el, 'tbl')) readTable(el, out)
      }
      cells.push(texts.join(' ').trim())
    }
    table.push(cells)
  }
}

function bodyContent(documentEl: Element | null): DocContent {
  const body = documentEl ? Array.from(documentEl.children).find((c) => isW(c, 'body')) : undefined
  if (!body) throw new VtFileError(UNREADABLE)
  const out: DocContent = { paragraphs: [], tables: [] }
  for (const el of children(body)) {
    if (isW(el, 'p')) {
      const text = paragraphText(el).trim()
      if (text !== '') out.paragraphs.push(text)
    } else if (isW(el, 'tbl')) readTable(el, out)
  }
  return out
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) throw new VtFileError(UNREADABLE)
  return doc
}

/** A `word/document.xml` as text: paragraphs and tables (pure). */
export function documentXmlToContent(xml: string): DocContent {
  return bodyContent(parseXml(xml).documentElement)
}

/**
 * The main document's path in the package (no leading slash): the target of
 * the officeDocument relationship in `_rels/.rels` (transitional or strict
 * type), else `word/document.xml`.
 */
function mainPartName(rels: Element | null): string {
  const rel = rels ? Array.from(rels.getElementsByTagNameNS(RELS_NS, 'Relationship'))
    .find((r) => (r.getAttribute('Type') ?? '').endsWith('/officeDocument')) : undefined
  const target = rel?.getAttribute('Target')?.replace(/^\/+/, '')
  return target ? target : DEFAULT_MAIN
}

/** The root element of a flat Word XML package part (`pkg:name` with its leading slash). */
function flatPart(doc: Document, name: string): Element | null {
  const part = Array.from(doc.getElementsByTagNameNS(PKG_NS, 'part'))
    .find((p) => p.getAttributeNS(PKG_NS, 'name') === `/${name}`)
  const data = part ? Array.from(part.children).find((c) => c.namespaceURI === PKG_NS && c.localName === 'xmlData') : undefined
  return data?.firstElementChild ?? null
}

/** The main document part of a flat Word XML package. */
function flatPackageContent(xml: string): DocContent {
  const doc = parseXml(xml)
  return bodyContent(flatPart(doc, mainPartName(flatPart(doc, '_rels/.rels'))))
}

/**
 * The text of an uploaded request document. Refuses a file over 10 MB, a
 * Word 97-2003 binary (OLE header D0 CF 11 E0), and anything that is not a
 * .docx or Word XML, each with a message for the user.
 */
export async function readRequestDocument(file: Blob): Promise<DocContent> {
  if (file.size > PDX_MAX_BYTES) throw new VtFileError('File lớn hơn 10 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new VtFileError('File .doc kiểu cũ: mở bằng Word và lưu lại dạng .docx')
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const JSZip = (await import('jszip')).default
    let xml: string
    try {
      const zip = await JSZip.loadAsync(bytes)
      const relsEntry = zip.file('_rels/.rels')
      const rels = relsEntry ? parseXml(await relsEntry.async('string')).documentElement : null
      const entry = zip.file(mainPartName(rels))
      if (!entry) throw new VtFileError(UNREADABLE)
      xml = await entry.async('string')
    } catch {
      throw new VtFileError(UNREADABLE)
    }
    return documentXmlToContent(xml)
  }
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '').trimStart()
  if (text.startsWith('<?xml') && text.includes('pkg:package')) return flatPackageContent(text)
  throw new VtFileError(UNREADABLE)
}
