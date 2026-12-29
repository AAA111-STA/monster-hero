/**
 * Tiny safe expression evaluator for declarative learning scenes.
 * Supports arithmetic, comparisons, logic, ternary and common math functions
 * without using eval / Function, so model-generated expressions stay sandboxed.
 */

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string };

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  atan2: (y, x) => Math.atan2(y, x),
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  exp: (x) => Math.exp(x),
  log: (x) => Math.log(x),
  ln: (x) => Math.log(x),
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  pow: (a, b) => Math.pow(a, b),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  rad: (d) => (d * Math.PI) / 180,
  deg: (r) => (r * 180) / Math.PI,
  sign: (x) => Math.sign(x),
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  true: 1,
  false: 0,
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = input;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new Error(`Invalid number at ${i}`);
      tokens.push({ kind: 'num', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i))!;
      tokens.push({ kind: 'ident', value: m[0] });
      i += m[0].length;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/^%(),?:<>!'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character: ${ch}`);
  }
  return tokens;
}

export function evaluateExpression(expr: string, vars: Record<string, number>): number | boolean {
  const tokens = tokenize(expr);
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = (value?: string) => {
    const t = tokens[pos];
    if (!t) throw new Error('Unexpected end of expression');
    if (value !== undefined && !(t.kind === 'op' && t.value === value)) throw new Error(`Expected ${value}`);
    pos += 1;
    return t;
  };
  const num = (v: number | boolean): number => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
  const bool = (v: number | boolean): boolean => (typeof v === 'boolean' ? v : v !== 0);

  function parseTernary(): number | boolean {
    const cond = parseOr();
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '?') {
      consume('?');
      const a = parseTernary();
      consume(':');
      const b = parseTernary();
      return bool(cond) ? a : b;
    }
    return cond;
  }
  function parseOr(): number | boolean {
    let left = parseAnd();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value === '||') {
      consume('||');
      const right = parseAnd();
      left = bool(left) || bool(right);
    }
    return left;
  }
  function parseAnd(): number | boolean {
    let left = parseComparison();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value === '&&') {
      consume('&&');
      const right = parseComparison();
      left = bool(left) && bool(right);
    }
    return left;
  }
  function parseComparison(): number | boolean {
    let left = parseAdd();
    const t = peek();
    if (t?.kind === 'op' && ['>=', '<=', '==', '!=', '>', '<'].includes(t.value)) {
      consume();
      const right = parseAdd();
      const a = num(left);
      const b = num(right);
      switch (t.value) {
        case '>=': return a >= b;
        case '<=': return a <= b;
        case '==': return Math.abs(a - b) < 1e-9;
        case '!=': return Math.abs(a - b) >= 1e-9;
        case '>': return a > b;
        case '<': return a < b;
      }
    }
    return left;
  }
  function parseAdd(): number | boolean {
    let left = num(parseMul());
    while (peek()?.kind === 'op' && ['+', '-'].includes((peek() as { value: string }).value)) {
      const op = consume().value as string;
      const right = num(parseMul());
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseMul(): number | boolean {
    let left = num(parseUnary());
    while (peek()?.kind === 'op' && ['*', '/', '%'].includes((peek() as { value: string }).value)) {
      const op = consume().value as string;
      const right = num(parseUnary());
      left = op === '*' ? left * right : op === '/' ? left / Math.max(1e-12, Math.abs(right)) * (right < 0 ? -1 : 1) : left % right;
    }
    return left;
  }
  function parseUnary(): number | boolean {
    const t = peek();
    if (t?.kind === 'op' && t.value === '-') { consume(); return -num(parseUnary()); }
    if (t?.kind === 'op' && t.value === '+') { consume(); return num(parseUnary()); }
    if (t?.kind === 'op' && t.value === '!') { consume(); return !bool(parseUnary()); }
    return parsePower();
  }
  function parsePower(): number | boolean {
    const base = num(parsePrimary());
    const t = peek();
    if (t?.kind === 'op' && t.value === '^') {
      consume('^');
      return Math.pow(base, num(parseUnary()));
    }
    return base;
  }
  function parsePrimary(): number | boolean {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');
    if (t.kind === 'num') { consume(); return t.value; }
    if (t.kind === 'ident') {
      consume();
      const name = t.value;
      const lower = name.toLowerCase();
      if (peek()?.kind === 'op' && (peek() as { value: string }).value === '(') {
        consume('(');
        const args: number[] = [];
        if (!(peek()?.kind === 'op' && (peek() as { value: string }).value === ')')) {
          args.push(num(parseTernary()));
          while (peek()?.kind === 'op' && (peek() as { value: string }).value === ',') {
            consume(',');
            args.push(num(parseTernary()));
          }
        }
        consume(')');
        const fn = FUNCTIONS[lower];
        if (!fn) throw new Error(`Unknown function: ${name}`);
        return fn(...args);
      }
      if (name in vars && Number.isFinite(Number(vars[name]))) return Number(vars[name]);
      if (name in CONSTANTS) return CONSTANTS[name];
      if (lower in vars && Number.isFinite(Number(vars[lower]))) return Number(vars[lower]);
      if (lower in CONSTANTS) return CONSTANTS[lower];
      throw new Error(`Unknown identifier: ${name}`);
    }
    if (t.kind === 'op' && t.value === '(') {
      consume('(');
      const value = parseTernary();
      consume(')');
      return value;
    }
    throw new Error(`Unexpected token: ${t.value}`);
  }

  const result = parseTernary();
  if (pos < tokens.length) throw new Error('Unexpected trailing tokens');
  return result;
}

export function evalNumber(value: unknown, vars: Record<string, number>, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const r = evaluateExpression(value, vars);
      const n = typeof r === 'boolean' ? (r ? 1 : 0) : r;
      if (Number.isFinite(n)) return n;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function evalVec3(value: unknown, vars: Record<string, number>, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(value) && value.length >= 3) {
    return [
      evalNumber(value[0], vars, fallback[0]),
      evalNumber(value[1], vars, fallback[1]),
      evalNumber(value[2], vars, fallback[2]),
    ];
  }
  return fallback;
}

export function evalCondition(value: unknown, vars: Record<string, number>): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    try {
      const r = evaluateExpression(value, vars);
      return typeof r === 'boolean' ? r : r !== 0;
    } catch {
      return true;
    }
  }
  return true;
}