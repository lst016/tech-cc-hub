// Directly ported from upstream KnowledgeFileReader; host path/item lookups are intentionally removed at this adapter boundary.
import { Document, type FileReader } from '@vectorstores/core'
import { CSVReader } from '@vectorstores/readers/csv'
import { DocxReader } from '@vectorstores/readers/docx'
import { HTMLReader } from '@vectorstores/readers/html'
import { JSONReader } from '@vectorstores/readers/json'
import { MarkdownReader } from '@vectorstores/readers/markdown'
import { PDFReader } from '@vectorstores/readers/pdf'
import { TextFileReader } from '@vectorstores/readers/text'
import path from 'node:path'

export function createSupportedFileReader(filePath: string): FileReader<Document> {
  switch (path.extname(filePath).toLowerCase()) {
    case '.pdf': return new PDFReader()
    case '.csv': return new CSVReader()
    case '.docx': return new DocxReader()
    case '.html': case '.htm': return new HTMLReader()
    case '.json': return new JSONReader()
    case '.markdown': case '.md': case '.mdx': return new MarkdownReader()
    default: return new TextFileReader()
  }
}

export async function loadKnowledgeFile(filePath: string): Promise<Document[]> {
  const documents = await createSupportedFileReader(filePath).loadData(filePath)
  return documents.map((document) => new Document({ text: document.text, metadata: { source: filePath } }))
}
