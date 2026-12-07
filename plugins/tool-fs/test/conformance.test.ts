import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runToolConformance } from '../../../contracts/tool/testkit.ts'
import { createTools } from '../tools.ts'

runToolConformance('文件工具', () =>
  createTools(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tool-fs-'))),
)
