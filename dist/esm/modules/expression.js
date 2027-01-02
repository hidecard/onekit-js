const blockedIdentifiers = new Set(['globalThis', 'window', 'document', 'Function', 'eval', 'constructor', '__proto__', 'prototype', 'import', 'new']);
function tokenize(input) {
    const tokens = [];
    let index = 0;
    while (index < input.length) {
        const rest = input.slice(index);
        const whitespace = rest.match(/^\s+/);
        if (whitespace) {
            index += whitespace[0].length;
            continue;
        }
        const string = rest.match(/^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
        if (string) {
            tokens.push({ type: 'string', value: string[0] });
            index += string[0].length;
            continue;
        }
        const number = rest.match(/^\d+(?:\.\d+)?/);
        if (number) {
            tokens.push({ type: 'number', value: number[0] });
            index += number[0].length;
            continue;
        }
        const identifier = rest.match(/^[A-Za-z_$][\w$]*/);
        if (identifier) {
            if (blockedIdentifiers.has(identifier[0]))
                throw new Error(`Blocked identifier: ${identifier[0]}`);
            tokens.push({ type: 'identifier', value: identifier[0] });
            index += identifier[0].length;
            continue;
        }
        const operator = rest.match(/^(===|!==|==|!=|>=|<=|&&|\|\||[+\-*/%><!?:.,()[\]])/);
        if (operator) {
            const value = operator[0];
            tokens.push({ type: value.match(/^[()[\].,?:]$/) ? 'punctuation' : 'operator', value });
            index += value.length;
            continue;
        }
        throw new Error(`Unsupported token near: ${rest.slice(0, 12)}`);
    }
    tokens.push({ type: 'eof', value: '' });
    return tokens;
}
class Parser {
    tokens;
    context;
    index = 0;
    constructor(tokens, context) {
        this.tokens = tokens;
        this.context = context;
    }
    parse() {
        const result = this.parseConditional();
        if (this.peek().type !== 'eof')
            throw new Error(`Unexpected token: ${this.peek().value}`);
        return result;
    }
    peek() { return this.tokens[this.index]; }
    take(value) {
        const token = this.peek();
        if (value && token.value !== value)
            throw new Error(`Expected ${value}, received ${token.value}`);
        this.index += 1;
        return token;
    }
    parseConditional() {
        const condition = this.parseOr();
        if (this.peek().value !== '?')
            return condition;
        this.take('?');
        const whenTrue = this.parseConditional();
        this.take(':');
        const whenFalse = this.parseConditional();
        return condition ? whenTrue : whenFalse;
    }
    parseOr() {
        let value = this.parseAnd();
        while (this.peek().value === '||') {
            this.take();
            const right = this.parseAnd();
            value = value || right;
        }
        return value;
    }
    parseAnd() {
        let value = this.parseEquality();
        while (this.peek().value === '&&') {
            this.take();
            const right = this.parseEquality();
            value = value && right;
        }
        return value;
    }
    parseEquality() {
        let value = this.parseComparison();
        while (['===', '!==', '==', '!='].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseComparison();
            value = operator === '===' ? value === right : operator === '!==' ? value !== right : operator === '==' ? value == right : value != right;
        }
        return value;
    }
    parseComparison() {
        let value = this.parseTerm();
        while (['>', '<', '>=', '<='].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseTerm();
            if (operator === '>')
                value = value > right;
            if (operator === '<')
                value = value < right;
            if (operator === '>=')
                value = value >= right;
            if (operator === '<=')
                value = value <= right;
        }
        return value;
    }
    parseTerm() {
        let value = this.parseFactor();
        while (['+', '-'].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseFactor();
            value = operator === '+' ? value + right : value - right;
        }
        return value;
    }
    parseFactor() {
        let value = this.parseUnary();
        while (['*', '/', '%'].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseUnary();
            if (operator === '*')
                value = value * right;
            if (operator === '/')
                value = value / right;
            if (operator === '%')
                value = value % right;
        }
        return value;
    }
    parseUnary() {
        if (this.peek().value === '!') {
            this.take();
            return !this.parseUnary();
        }
        if (this.peek().value === '-') {
            this.take();
            return -this.parseUnary();
        }
        if (this.peek().value === '+') {
            this.take();
            return +this.parseUnary();
        }
        return this.parsePostfix().value;
    }
    parsePostfix() {
        let reference = this.parsePrimary();
        while (this.peek().value === '.' || this.peek().value === '[' || this.peek().value === '(') {
            if (this.peek().value === '.') {
                this.take('.');
                const key = this.take().value;
                if (blockedIdentifiers.has(key))
                    throw new Error(`Blocked property: ${key}`);
                const owner = reference.value;
                reference = { value: owner == null ? undefined : owner[key], owner };
            }
            else if (this.peek().value === '[') {
                this.take('[');
                const key = this.parseConditional();
                this.take(']');
                const owner = reference.value;
                reference = { value: owner == null ? undefined : owner[key], owner };
            }
            else {
                this.take('(');
                const args = [];
                if (this.peek().value !== ')') {
                    do {
                        args.push(this.parseConditional());
                    } while (this.peek().value === ',' && (this.take(), true));
                }
                this.take(')');
                if (typeof reference.value !== 'function')
                    throw new Error('Expression value is not callable');
                reference = { value: reference.value.apply(reference.owner ?? this.context, args), owner: this.context };
            }
        }
        return reference;
    }
    parsePrimary() {
        const token = this.take();
        if (token.type === 'number')
            return { value: Number(token.value), owner: this.context };
        if (token.type === 'string')
            return { value: JSON.parse(token.value[0] === '"' ? token.value : `"${token.value.slice(1, -1).replace(/"/g, '\\"')}"`), owner: this.context };
        if (token.value === '(') {
            const value = this.parseConditional();
            this.take(')');
            return { value, owner: this.context };
        }
        if (token.type === 'identifier') {
            if (token.value === 'true')
                return { value: true, owner: this.context };
            if (token.value === 'false')
                return { value: false, owner: this.context };
            if (token.value === 'null')
                return { value: null, owner: this.context };
            return { value: this.context[token.value], owner: this.context };
        }
        throw new Error(`Unexpected token: ${token.value}`);
    }
}
function evaluateSafeExpression(expression, context) {
    if (!expression.trim() || /[;{}]|=>|`/.test(expression))
        return undefined;
    try {
        return new Parser(tokenize(expression), context ?? {}).parse();
    }
    catch {
        return undefined;
    }
}

export { evaluateSafeExpression };
//# sourceMappingURL=expression.js.map
