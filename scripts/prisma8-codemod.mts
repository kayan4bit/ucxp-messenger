// One-shot codemod: Prisma ORM 6 classic delegate calls → Prisma ORM 8 fluent
// API (db.orm.public.<Model>). Run: node scripts/prisma8-codemod.mjs
// Shapes it cannot translate safely are left untouched and marked with
// "PRISMA8-MANUAL" for a human/agent pass.
import { Project, SyntaxKind, Node, type ObjectLiteralExpression, type CallExpression, type PropertyAssignment, type SourceFile, type Expression, type Node as TsNode } from 'ts-morph'

const OPS = new Set(['gte', 'lte', 'gt', 'lt', 'in', 'notIn', 'contains', 'equals', 'not', 'mode', 'startsWith', 'endsWith'])
const DB_RECEIVERS = new Set(['db', 'tx'])
const rowVar = 'p8row'
let manualCount = 0

function pascal(s: string) { return s.charAt(0).toUpperCase() + s.slice(1) }

function getText(node: Expression): string { return node.getText() }

function isOperatorObject(node: TsNode): boolean {
  return Node.isObjectLiteralExpression(node) && node.getProperties().some((p) => Node.isPropertyAssignment(p) && OPS.has(p.getName()))
}

function flagManual(node: TsNode, why: string) {
  manualCount++
  const start = node.getStartLineNumber()
  const sf = node.getSourceFile()
  sf.insertText(start - 1, `// PRISMA8-MANUAL: ${why}\n`)
}

// ── where ────────────────────────────────────────────────────
// Returns { objectForm } | { lambda, needsAnd, needsOr, needsNot } | null (manual)
type WhereResult = { text: string; and: boolean; or: boolean; not: boolean }

function condForObject(rowVar2: string, key: string, value: Expression, used: { and: boolean; or: boolean; not: boolean }): string | null {
  if (Node.isObjectLiteralExpression(value)) {
    const parts: string[] = []
    for (const prop of value.getProperties()) {
      if (!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop)) return null
      const name = prop.getName()
      const val = Node.isPropertyAssignment(prop) ? prop.getInitializer() : null
      if (!val) return null
      switch (name) {
        case 'gte': parts.push(`${rowVar2}.${key}.gte(${getText(val)})`); break
        case 'lte': parts.push(`${rowVar2}.${key}.lte(${getText(val)})`); break
        case 'gt': parts.push(`${rowVar2}.${key}.gt(${getText(val)})`); break
        case 'lt': parts.push(`${rowVar2}.${key}.lt(${getText(val)})`); break
        case 'equals': parts.push(`${rowVar2}.${key}.eq(${getText(val)})`); break
        case 'in': parts.push(`${rowVar2}.${key}.in(${getText(val)})`); break
        case 'notIn': parts.push(`${rowVar2}.${key}.notIn(${getText(val)})`); break
        case 'contains': {
          const insensitive = value.getProperty('mode')
          const ilike = Node.isPropertyAssignment(insensitive) && getText(insensitive.getInitializerOrThrow()).includes('insensitive')
          const m = ilike ? 'ilike' : 'like'
          parts.push(`${rowVar2}.${key}.${m}(\`%$\{${getText(val)}}%\`)`.replace('$\{', '${'))
          break
        }
        case 'startsWith': parts.push(`${rowVar2}.${key}.like(\`$\{${getText(val)}}%\`)`.replace('$\{', '${')); break
        case 'endsWith': parts.push(`${rowVar2}.${key}.like(\`%$\{${getText(val)}}\`)`.replace('$\{', '${')); break
        case 'not': {
          used.not = true
          const inner = condForObject(rowVar2, key, val, used)
          if (!inner) return null
          parts.push(`not(${inner})`)
          break
        }
        case 'mode': break // consumed by contains
        default: return null
      }
    }
    if (parts.length === 0) return null
    if (parts.length === 1) return parts[0]
    used.and = true
    return `and(${parts.join(', ')})`
  }
  // plain value (shorthand, literal, identifier, null)
  return `${rowVar2}.${key}.eq(${getText(value)})`
}

function translateWhere(where: Expression): WhereResult | null {
  if (Node.isObjectLiteralExpression(where)) {
    const objectParts: string[] = []
    const lambdaParts: string[] = []
    const used = { and: false, or: false, not: false }
    for (const prop of where.getProperties()) {
      if (Node.isShorthandPropertyAssignment(prop)) {
        objectParts.push(prop.getText())
        continue
      }
      if (!Node.isPropertyAssignment(prop)) return null
      const name = prop.getName()
      const value = prop.getInitializerOrThrow()
      if (name === 'OR') {
        if (!Node.isArrayLiteralExpression(value)) return null
        const inner = value.getElements().map((el) => translateWhereToCond(el, used))
        if (inner.some((x) => x === null)) return null
        used.or = true
        lambdaParts.push(`or(${inner.join(', ')})`)
        continue
      }
      if (name === 'AND') {
        if (!Node.isArrayLiteralExpression(value)) return null
        const inner = value.getElements().map((el) => translateWhereToCond(el, used))
        if (inner.some((x) => x === null)) return null
        used.and = true
        lambdaParts.push(`and(${inner.join(', ')})`)
        continue
      }
      if (name === 'NOT') {
        used.not = true
        const inner = translateWhereToCond(value, used)
        if (!inner) return null
        lambdaParts.push(`not(${inner})`)
        continue
      }
      // relation filters (some/every/none)
      if (Node.isObjectLiteralExpression(value) && value.getProperty('some')) {
        return null // rare — manual pass
      }
      if (isOperatorObject(value)) {
        const cond = condForObject(rowVar, name, value, used)
        if (!cond) return null
        lambdaParts.push(cond)
        continue
      }
      objectParts.push(prop.getText())
    }
    if (objectParts.length > 0 && lambdaParts.length === 0) {
      return { text: `.where(${where.getText()})`, and: false, or: false, not: false }
    }
    if (objectParts.length > 0 && lambdaParts.length > 0) {
      // mix: object equality parts become eq conditions in the same lambda
      for (const op of where.getProperties()) {
        if (Node.isShorthandPropertyAssignment(op)) {
          lambdaParts.push(`${rowVar}.${op.getName()}.eq(${op.getName()})`)
        } else if (Node.isPropertyAssignment(op)) {
          const v = op.getInitializerOrThrow()
          if (isOperatorObject(v) || ['OR', 'AND', 'NOT'].includes(op.getName())) continue
          if (Node.isObjectLiteralExpression(v) && v.getProperty('some')) return null
          lambdaParts.push(`${rowVar}.${op.getName()}.eq(${v.getText()})`)
        }
      }
    }
    if (lambdaParts.length === 0) return { text: `.where(${where.getText()})`, and: false, or: false, not: false }
    const body = lambdaParts.length === 1 ? lambdaParts[0] : (used.and = true, `and(${lambdaParts.join(', ')})`)
    return { text: `.where((${rowVar}) => ${body})`, and: used.and, or: used.or, not: used.not }
  }
  return null // identifier where — manual pass
}

function translateWhereToCond(where: Expression, used: { and: boolean; or: boolean; not: boolean }): string | null {
  if (!Node.isObjectLiteralExpression(where)) return null
  const parts: string[] = []
  for (const prop of where.getProperties()) {
    if (Node.isShorthandPropertyAssignment(prop)) {
      parts.push(`${rowVar}.${prop.getName()}.eq(${prop.getName()})`)
      continue
    }
    if (!Node.isPropertyAssignment(prop)) return null
    const name = prop.getName()
    const value = prop.getInitializerOrThrow()
    if (name === 'OR' || name === 'AND' || name === 'NOT') return null
    if (isOperatorObject(value)) {
      const cond = condForObject(rowVar, name, value, used)
      if (!cond) return null
      parts.push(cond)
      continue
    }
    parts.push(`${rowVar}.${name}.eq(${value.getText()})`)
  }
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]
  used.and = true
  return `and(${parts.join(', ')})`
}

// ── orderBy ──────────────────────────────────────────────────
function translateOrderBy(node: Expression): string | null {
  if (Node.isObjectLiteralExpression(node)) {
    const parts: string[] = []
    for (const prop of node.getProperties()) {
      if (!Node.isPropertyAssignment(prop)) return null
      const dir = prop.getInitializerOrThrow().getText().replace(/['"]/g, '')
      if (dir !== 'asc' && dir !== 'desc') return null
      parts.push(`(${rowVar}) => ${rowVar}.${prop.getName()}.${dir}()`)
    }
    if (parts.length === 0) return null
    return parts.length === 1 ? parts[0] : `[${parts.join(', ')}]`
  }
  if (Node.isArrayLiteralExpression(node)) {
    const parts = node.getElements().map((el) => translateOrderBy(el))
    if (parts.some((p) => p === null)) return null
    return `[${parts!.join(', ')}]`
  }
  return null
}

// ── select / include ─────────────────────────────────────────
function translateSelect(node: Expression): string | null {
  if (!Node.isObjectLiteralExpression(node)) return null
  const names: string[] = []
  for (const prop of node.getProperties()) {
    if (!Node.isPropertyAssignment(prop)) return null
    const v = prop.getInitializerOrThrow().getText()
    if (v !== 'true') return null
    names.push(prop.getName())
  }
  if (names.length === 0) return null
  return `.select(${names.map((n) => `'${n}'`).join(', ')})`
}

function translateInclude(node: Expression): string | null {
  if (!Node.isObjectLiteralExpression(node)) return null
  const parts: string[] = []
  for (const prop of node.getProperties()) {
    if (!Node.isPropertyAssignment(prop)) return null
    const rel = prop.getName()
    const v = prop.getInitializerOrThrow()
    if (v.getText() === 'true') { parts.push(`.include('${rel}')`); continue }
    if (rel === '_count') return null // manual: value shape changes (_count.x → x)
    if (!Node.isObjectLiteralExpression(v)) return null
    const inner = v
    const chain: string[] = []
    const w = inner.getProperty('where')
    if (w) {
      const wr = translateWhere((w as PropertyAssignment).getInitializerOrThrow())
      if (!wr) return null
      chain.push(wr.text)
      if (wr.and || wr.or || wr.not) return null // combinator imports in nested callback — manual
    }
    const o = inner.getProperty('orderBy')
    if (o) {
      const ob = translateOrderBy((o as PropertyAssignment).getInitializerOrThrow())
      if (!ob) return null
      chain.push(`.orderBy(${ob})`)
    }
    const t = inner.getProperty('take')
    if (t) chain.push(`.limit(${(t as PropertyAssignment).getInitializerOrThrow().getText()})`)
    const s = inner.getProperty('skip')
    if (s) chain.push(`.offset(${(s as PropertyAssignment).getInitializerOrThrow().getText()})`)
    const sel = inner.getProperty('select')
    if (sel) {
      const selText = translateSelect((sel as PropertyAssignment).getInitializerOrThrow())
      if (!selText) return null
      chain.push(selText)
    }
    parts.push(`.include('${rel}', (${rel}) => ${rel}${chain.join('')})`)
  }
  if (parts.length === 0) return null
  return parts.join('')
}

// ── main call transform ──────────────────────────────────────
function transformCall(call: CallExpression): boolean {
  const expr = call.getExpression()
  if (!Node.isPropertyAccessExpression(expr)) return false
  const method = expr.getName()
  const recv = expr.getExpression()
  if (!Node.isPropertyAccessExpression(recv)) return false
  const model = recv.getName()
  const base = recv.getExpression()
  if (!Node.isIdentifier(base) || !DB_RECEIVERS.has(base.getText())) return false
  if (!/^[a-z][a-zA-Z0-9]*$/.test(model)) return false

  const args = call.getArguments()
  const arg0 = args[0]
  const argNode = arg0 && Node.isObjectLiteralExpression(arg0) ? arg0 as ObjectLiteralExpression : null

  const prop = (name: string): Expression | undefined => {
    if (!argNode) return undefined
    const p = argNode.getProperty(name)
    if (p && Node.isPropertyAssignment(p)) return p.getInitializerOrThrow()
    return undefined
  }
  const hasExtra = argNode ? argNode.getProperties().some((p) => Node.isPropertyAssignment(p) && !['where', 'data', 'orderBy', 'take', 'skip', 'select', 'include'].includes(p.getName())) : args.length > 0
  if (hasExtra && !['create', 'deleteMany', 'count'].includes(method)) {
    flagManual(call, `${model}.${method}: unsupported argument shape`)
    return true
  }

  let out: string | null = null
  const where = prop('where')
  let imports = { and: false, or: false, not: false }

  if (method === 'findUnique' || method === 'findFirst' || method === 'findUniqueOrThrow' || method === 'findFirstOrThrow') {
    if (!where) {
      out = `.${''.trim()}`.slice(0, 0) || '' // no where
      out = ''
    } else {
      const wr = translateWhere(where)
      if (!wr) { flagManual(call, `${model}.${method}: where shape`); return true }
      out = wr.text
      imports = { and: wr.and, or: wr.or, not: wr.not }
    }
    const sel = prop('select')
    if (sel) {
      const s = translateSelect(sel)
      if (!s) { flagManual(call, `${model}.${method}: select shape`); return true }
      out += s
    }
    const inc = prop('include')
    if (inc) {
      const i = translateInclude(inc)
      if (!i) { flagManual(call, `${model}.${method}: include shape`); return true }
      out += i
    }
    const ob = prop('orderBy')
    if (ob) {
      const o = translateOrderBy(ob)
      if (!o) { flagManual(call, `${model}.${method}: orderBy shape`); return true }
      out += `.orderBy(${o})`
    }
    // findUnique on id → first({ id }); otherwise where(...).first()
    let isPkLookup = false
    if (method === 'findUnique' && where && Node.isObjectLiteralExpression(where) && where.getProperties().length === 1) {
      const first = where.getProperties()[0]
      isPkLookup = first.getName() === 'id' && out === ''
    }
    out += isPkLookup ? `.first(${where!.getText()})` : '.first()'
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${out}`)
    addImports(call.getSourceFile(), imports)
    return true
  }

  if (method === 'findMany') {
    let chain = ''
    if (where) {
      const wr = translateWhere(where)
      if (!wr) { flagManual(call, `${model}.findMany: where shape`); return true }
      chain += wr.text
      imports = { and: wr.and, or: wr.or, not: wr.not }
    }
    const sel = prop('select')
    if (sel) {
      const s = translateSelect(sel)
      if (!s) { flagManual(call, `${model}.findMany: select shape`); return true }
      chain += s
    }
    const inc = prop('include')
    if (inc) {
      const i = translateInclude(inc)
      if (!i) { flagManual(call, `${model}.findMany: include shape`); return true }
      chain += i
    }
    const ob = prop('orderBy')
    if (ob) {
      const o = translateOrderBy(ob)
      if (!o) { flagManual(call, `${model}.findMany: orderBy shape`); return true }
      chain += `.orderBy(${o})`
    }
    const take = prop('take')
    if (take) chain += `.limit(${take.getText()})`
    const skip = prop('skip')
    if (skip) chain += `.offset(${skip.getText()})`
    chain += '.all()'
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${chain}`)
    addImports(call.getSourceFile(), imports)
    return true
  }

  if (method === 'count') {
    let chain = ''
    if (where) {
      const wr = translateWhere(where)
      if (!wr) { flagManual(call, `${model}.count: where shape`); return true }
      chain += wr.text
      imports = { and: wr.and, or: wr.or, not: wr.not }
    }
    chain += `.aggregate((p8agg) => ({ p8n: p8agg.count() })).then((p8r) => p8r.p8n)`
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${chain}`)
    addImports(call.getSourceFile(), imports)
    return true
  }

  if (method === 'create' || method === 'createMany') {
    const data = prop('data')
    if (!data) { flagManual(call, `${model}.${method}: no data`); return true }
    const inc = prop('include')
    const sel = prop('select')
    let prefix = ''
    if (inc || sel) { flagManual(call, `${model}.${method}: include/select on create`); return true }
    const terminal = method === 'create' ? `.create(${data.getText()})` : `.createAll(${data.getText()})`
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${prefix}${terminal}`)
    return true
  }

  if (method === 'update' || method === 'updateMany') {
    const data = prop('data')
    if (!where || !data) { flagManual(call, `${model}.${method}: needs where+data`); return true }
    const wr = translateWhere(where)
    if (!wr) { flagManual(call, `${model}.${method}: where shape`); return true }
    const terminal = method === 'update' ? `.updateFirst(${data.getText()})` : `.updateAll(${data.getText()})`
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${wr.text}${terminal}`)
    addImports(call.getSourceFile(), { and: wr.and, or: wr.or, not: wr.not })
    return true
  }

  if (method === 'upsert') {
    const update = prop('update')
    const create = prop('create')
    if (!where || !update || !create) { flagManual(call, `${model}.upsert: shape`); return true }
    const wr = translateWhere(where)
    if (!wr) { flagManual(call, `${model}.upsert: where shape`); return true }
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${wr.text}.upsert({ create: ${create.getText()}, update: ${update.getText()} })`)
    addImports(call.getSourceFile(), { and: wr.and, or: wr.or, not: wr.not })
    return true
  }

  if (method === 'delete' || method === 'deleteMany') {
    if (!where) { flagManual(call, `${model}.${method}: needs where`); return true }
    const wr = translateWhere(where)
    if (!wr) { flagManual(call, `${model}.${method}: where shape`); return true }
    const terminal = method === 'delete' ? '.deleteFirst()' : '.deleteAll()'
    call.replaceWithText(`${base.getText()}.orm.public.${pascal(model)}${wr.text}${terminal}`)
    addImports(call.getSourceFile(), { and: wr.and, or: wr.or, not: wr.not })
    return true
  }

  return false
}

function addImports(sf: SourceFile, needs: { and: boolean; or: boolean; not: boolean }) {
  const wanted = Object.entries(needs).filter(([, v]) => v).map(([k]) => k)
  if (wanted.length === 0) return
  const existing = sf.getImportDeclaration('@prisma/orm-postgres/orm-client')
  if (existing) {
    const names = existing.getNamedImports().map((n) => n.getName())
    const missing = wanted.filter((w) => !names.includes(w))
    if (missing.length > 0) existing.addNamedImports(missing)
    return
  }
  sf.addImportDeclaration({ moduleSpecifier: '@prisma/orm-postgres/orm-client', namedImports: wanted })
}

const project = new Project({
  skipLoadingLibFiles: true,
  useInMemoryFileSystem: false,
  compilerOptions: {
    allowJs: true,
    jsx: 4, // ReactJSX
    esModuleInterop: true,
    target: 99, // Latest
    module: 99,
    moduleResolution: 100, // Bundler
    skipLibCheck: true,
    resolveJsonModule: true,
  },
})
project.addSourceFilesAtPaths(['src/**/*.ts', 'src/**/*.tsx'])

const METHODS = new Set(['findUnique', 'findFirst', 'findUniqueOrThrow', 'findFirstOrThrow', 'findMany', 'count', 'create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'])

for (const sf of project.getSourceFiles()) {
  const path = sf.getFilePath()
  if (!path.includes('/src/')) continue
  // Re-scan after each replacement: ts-morph nodes go stale once their
  // parent text is replaced, so transform one call at a time.
  for (;;) {
    let found: CallExpression | undefined
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expr = call.getExpression()
      if (!Node.isPropertyAccessExpression(expr)) continue
      if (!METHODS.has(expr.getName())) continue
      const recv = expr.getExpression()
      if (!Node.isPropertyAccessExpression(recv)) continue
      const model = recv.getName()
      if (!/^[a-z][a-zA-Z0-9]*$/.test(model)) continue
      const base = recv.getExpression()
      if (!Node.isIdentifier(base) || !DB_RECEIVERS.has(base.getText())) continue
      found = call
      break
    }
    if (!found) break
    try {
      transformCall(found)
    } catch (err) {
      console.error('FAILED', path, err)
      break
    }
  }
}

project.saveSync()
console.log('manual flags:', manualCount)
