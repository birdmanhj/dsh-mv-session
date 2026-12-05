// 隔离测试：临时 DSH_HOME 造「工作区根目录型工作区 + v4 日志」场景，
// 验证修好的插件：① 认出 session.v4 ② 单会话模式不动工作区根。
// 全程在临时目录，不碰真实 ~/.dsh。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

const CLI = 'C:/Users/Andy/.dsh/profiles/desktop/node_modules/dsh-mv-session/lib/migrate_session.cjs'
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mvt-'))
const SESS = path.join(HOME, 'sessions')
const STOR = path.join(HOME, 'storages')
fs.mkdirSync(SESS, { recursive: true })
fs.mkdirSync(STOR, { recursive: true })

// 源 = 一个「工作区根」目录（真实存在的目录，模拟不能被搬走的那种）
const FROM = path.join(HOME, 'source-root')
fs.mkdirSync(FROM, { recursive: true })
const TO = path.join(HOME, 'target-ws')
fs.mkdirSync(TO, { recursive: true })

// 用插件自己的 projectKey 算目录名，避免测试夹具与实现不一致
const srcText = fs.readFileSync(CLI, 'utf8')
const pkBody = srcText.match(/function projectKey\(cwd\)\s*\{[\s\S]*?\n\}/)[0]
const projectKey = new Function(pkBody + '\nreturn projectKey;')()
const FROM_KEY = projectKey(FROM)
const TO_KEY = projectKey(TO)
console.log('临时 DSH_HOME: ' + HOME)
console.log('FROM        : ' + FROM)
console.log('FROM_KEY    : ' + FROM_KEY)

function writeLog(dir, sid, cwd, lines) {
  fs.mkdirSync(dir, { recursive: true })
  const hdr = JSON.stringify({ type: 'session', version: 4, id: sid, createdAt: 111, cwd }) + '\n'
  const f0 = zlib.zstdCompressSync(Buffer.from(hdr), { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } })
  const ev = lines.map((l, i) => JSON.stringify({ type: 'message', seq: i, text: l })).join('\n') + '\n'
  const f1 = zlib.zstdCompressSync(Buffer.from(ev), { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } })
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), Buffer.concat([f0, f1]))
}

const S1 = 'session-aaaa1111-0000-0000-0000-000000000001'
const S2 = 'session-bbbb2222-0000-0000-0000-000000000002'
writeLog(path.join(SESS, FROM_KEY, S1), S1, FROM, ['hello one'])
writeLog(path.join(SESS, FROM_KEY, S2), S2, FROM, ['hello two'])

fs.writeFileSync(path.join(STOR, 'workspace.json'), JSON.stringify({
  unit: { name: 'workspace', version: 2 },
  global: { initialized: true, workspaceIds: ['ws-from', 'ws-to'], archivedSessionIds: [] },
  tables: { workspaces: {
    'ws-from': { path: FROM, title: 'source-root', sessionIds: [S1, S2], createdAt: 'x', updatedAt: 'x' },
    'ws-to': { path: TO, title: 'target-ws', sessionIds: [], createdAt: 'x', updatedAt: 'x' },
  } },
}, null, 2))
fs.writeFileSync(path.join(STOR, 'session_projcache.json'), JSON.stringify({ unit: {}, global: {}, tables: { sessions: {} } }))

const run = (args) => {
  try { return execFileSync(process.execPath, [CLI, ...args, '--dsh-home', HOME], { encoding: 'utf8', timeout: 60000 }) }
  catch (e) { return (e.stdout || '') + (e.stderr || '') }
}
const asJson = (out) => {
  const i = out.indexOf('{')
  if (i < 0) throw new Error('no JSON in output: ' + out.slice(0, 300))
  return JSON.parse(out.slice(i))
}

console.log('\n=== 测试 1: 单会话 dry-run ===')
const p1 = asJson(run(['--session', S1, '--to', TO, '--dry-run']))
const steps1 = p1.plan.map(p => p.step)
console.log('步骤: ' + JSON.stringify(steps1))
const foundV4 = p1.plan.some(p => p.step === 'rewrite_header' && /session\.v4\.jsonl\.zstd$/.test(p.logPath || ''))
const hasMoveDir = p1.plan.some(p => p.step === 'move_dir')
const hasRootSymlink = p1.plan.some(p => p.step === 'symlink' && path.resolve(p.from) === path.resolve(FROM))
console.log('认出 session.v4.jsonl.zstd : ' + foundV4)
console.log('搬工作区根目录(危险)        : ' + hasMoveDir + '  必须 false')
console.log('给工作区根建 symlink        : ' + hasRootSymlink + '  必须 false')
console.log('只处理 1 个会话              : ' + (p1.discovered.sessions.length === 1))

console.log('\n=== 测试 2: 全工作区 dry-run（回归）===')
const p2 = asJson(run(['--from', FROM, '--to', path.join(HOME, 'other-ws'), '--dry-run', '--mkdir']))
const steps2 = p2.plan.map(p => p.step)
console.log('步骤: ' + JSON.stringify(steps2))
console.log('仍含 move_dir              : ' + steps2.includes('move_dir') + '  必须 true')
console.log('会话数                      : ' + p2.discovered.sessions.length)

console.log('\n=== 测试 3: 真实执行单会话迁移 ===')
const out3 = run(['--session', S1, '--to', TO, '--yes'])
let ok3 = false, detail3 = ''
try {
  const r = asJson(out3)
  ok3 = r.ok !== false
  detail3 = 'ok=' + r.ok
} catch (e) { detail3 = out3.slice(0, 200) }
console.log('执行结果: ' + detail3)

// 断言：源会话目录已移走，目标有了，源记录仍存在但只剩 S2
const srcS1 = fs.existsSync(path.join(SESS, FROM_KEY, S1))
const dstS1 = fs.existsSync(path.join(SESS, TO_KEY, S1))
const ws = JSON.parse(fs.readFileSync(path.join(STOR, 'workspace.json'), 'utf8'))
const recFrom = ws.tables.workspaces['ws-from']
const recTo = ws.tables.workspaces['ws-to']
const headerOk = (() => {
  const f = path.join(SESS, TO_KEY, S1, 'session.v4.jsonl.zstd')
  if (!fs.existsSync(f)) return false
  const buf = fs.readFileSync(f)
  // 第 0 帧：直接从开头解压到第一个 magic 之后不可靠，改用全量首行解析
  try {
    const all = zlib.zstdDecompressSync(buf).toString('utf8')
    return JSON.parse(all.split('\n')[0]).cwd === TO
  } catch { return false }
})()
console.log('\n源会话目录已移走            : ' + (!srcS1) + '  必须 true')
console.log('目标已有该会话              : ' + dstS1 + '  必须 true')
console.log('header cwd 已改为目标路径    : ' + headerOk)
console.log('源记录仍存在(未被删除)      : ' + (recFrom !== undefined))
console.log('源记录只剩 S2               : ' + JSON.stringify(recFrom?.sessionIds))
console.log('目标记录含 S1               : ' + JSON.stringify(recTo?.sessionIds))

const pass = foundV4 && !hasMoveDir && !hasRootSymlink && p1.discovered.sessions.length === 1
  && steps2.includes('move_dir') && p2.discovered.sessions.length === 2
  && !srcS1 && dstS1 && headerOk && recFrom !== undefined
  && recFrom.sessionIds.length === 1 && recFrom.sessionIds[0] === S2
  && recTo.sessionIds.includes(S1)
console.log('\n结论: ' + (pass ? 'PASS 两个缺陷均已修复，全工作区模式未回归' : 'FAIL'))
fs.rmSync(HOME, { recursive: true, force: true })
process.exit(pass ? 0 : 1)
