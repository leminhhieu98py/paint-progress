import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import YCDX_XML from '../../domain/vattu/__fixtures__/ycdx2675.xml?raw'
import { YCDX2675_CODES } from '../../domain/vattu/__fixtures__/ycdx2675'
import { documentXmlToContent, PDX_MAX_BYTES, readRequestDocument } from './docx'
import { VtFileError } from './xlsx'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** The sample's document.xml on its own, as a .docx holds it. */
function documentXml(): string {
  const start = YCDX_XML.indexOf('<w:document>')
  const end = YCDX_XML.indexOf('</w:document>') + '</w:document>'.length
  return YCDX_XML.slice(start, end).replace('<w:document>', `<w:document xmlns:w="${W}">`)
}

async function docx(files: Record<string, string>): Promise<Blob> {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(files)) zip.file(name, text)
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })])
}

async function readError(file: Blob): Promise<unknown> {
  return readRequestDocument(file).catch((e: unknown) => e)
}

describe('readRequestDocument', () => {
  it('reads Linh\'s Word XML (.doc saved as XML): header table, summary table, attachment line and the 29-line table', async () => {
    const doc = await readRequestDocument(new Blob([YCDX_XML]))
    expect(doc.tables).toHaveLength(3)
    expect(doc.tables[0]).toEqual([['Số 2675-2026-YCDX-BB1 (CPP-TS DVTH)', 'TP. Hồ Chí Minh, ngày 24 tháng 04 năm 2026']])
    expect(doc.tables[1][0]).toEqual(['Stt', 'Chủng loại', 'Đơn vị', 'Số lượng hiện có', 'Số lượng bổ sung', 'Thời hạn cung cấp'])
    const lines = doc.tables[2]
    expect(lines[0]).toEqual(['STT', 'Tên VTTB', 'Mã VTTB', 'Đơn vị', 'Số lượng hiện có', 'Số lượng bổ sung', 'Thời hạn cung cấp'])
    expect(lines.slice(1).map((r) => r[2])).toEqual(YCDX2675_CODES)
    expect(lines[6].slice(3)).toEqual(['M', '0', '1,540', '15/05/2026'])
    expect(lines[15][3]).toBe('Cái')
    expect(doc.paragraphs).toEqual(['Đính kèm Phiếu đề xuất số: 2675-2026-YCDX-BB1 (CPP-TS DVTH) ngày 24/04/2026'])
  })

  it('reads a .docx (zip) the same way', async () => {
    const fromXml = await readRequestDocument(new Blob([YCDX_XML]))
    const fromDocx = await readRequestDocument(await docx({ 'word/document.xml': documentXml() }))
    expect(fromDocx).toEqual(fromXml)
  })

  it('finds the main document through _rels/.rels when it is not word/document.xml, in a .docx and in Word XML', async () => {
    const fromXml = await readRequestDocument(new Blob([YCDX_XML]))
    const rels = (target: string) => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/>`
      + '</Relationships>'
    const zipped = await docx({ '_rels/.rels': rels('word/main.xml'), 'word/main.xml': documentXml(), 'word/document.xml': '<w:document' })
    expect(await readRequestDocument(zipped)).toEqual(fromXml)
    const flat = YCDX_XML
      .replace('pkg:name="/word/document.xml"', 'pkg:name="/word/main.xml"')
      .replace('<pkg:part ', `<pkg:part pkg:name="/_rels/.rels"><pkg:xmlData>${rels('/word/main.xml')}</pkg:xmlData></pkg:part><pkg:part `)
    expect(await readRequestDocument(new Blob([flat]))).toEqual(fromXml)
  })

  it('refuses a legacy binary .doc with the "save as .docx" message', async () => {
    const ole = new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])])
    expect(await readError(ole)).toEqual(new VtFileError('File .doc kiểu cũ: mở bằng Word và lưu lại dạng .docx'))
  })

  it('refuses a file over 10 MB before reading it', async () => {
    expect(await readError(new Blob([new Uint8Array(PDX_MAX_BYTES + 1)]))).toEqual(new VtFileError('File lớn hơn 10 MB'))
  })

  it('refuses anything else: plain text, a zip without word/document.xml, broken XML', async () => {
    const message = 'Không đọc được file Word. Hãy chọn file .docx'
    expect(await readError(new Blob(['Mã VTTB, Số lượng']))).toEqual(new VtFileError(message))
    expect(await readError(await docx({ 'xl/workbook.xml': '<x/>' }))).toEqual(new VtFileError(message))
    expect(await readError(await docx({ 'word/document.xml': '<w:document' }))).toEqual(new VtFileError(message))
    const err = await readError(new Blob(['<?xml version="1.0"?><pkg:package xmlns:pkg="x"></pkg:package>']))
    expect(err).toBeInstanceOf(VtFileError)
    expect((err as Error).message).toBe(message)
  })
})

describe('documentXmlToContent', () => {
  it('keeps a nested table as its own table after its parent, joins cell paragraphs and skips blank paragraphs', () => {
    const xml = `<w:document xmlns:w="${W}"><w:body>
      <w:p><w:r><w:t>Phiếu </w:t></w:r><w:r><w:t>đề xuất</w:t></w:r></w:p>
      <w:p><w:r><w:t>  </w:t></w:r></w:p>
      <w:tbl><w:tr>
        <w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>
        <w:tc><w:tbl><w:tr><w:tc><w:p><w:r><w:t>inner</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/></w:tc>
      </w:tr></w:tbl>
      <w:sdt><w:sdtContent><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve"> C </w:t></w:r><w:r><w:tab/><w:t>D</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:sdtContent></w:sdt>
      <w:p><w:r><w:t>Cuối</w:t></w:r></w:p>
    </w:body></w:document>`
    expect(documentXmlToContent(xml)).toEqual({
      paragraphs: ['Phiếu đề xuất', 'Cuối'],
      tables: [[['A B', '']], [['inner']], [['C  D']]],
    })
  })
})
