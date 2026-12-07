import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runToolConformance } from '../../../contracts/tool/testkit.ts'
import { createCommandTool } from '../tool.ts'

runToolConformance('只读命令工具', () =>
  createCommandTool(fs.mkdtempSync(path.join(os.tmpdir(), 'xation-tool-cmd-'))),
)
