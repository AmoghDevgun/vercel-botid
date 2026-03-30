// deobfuscate.js

const fs = require("fs");
const vm = require("vm");

const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;
const generate = require("@babel/generator").default;
const t = require("@babel/types");

// === Load source ===
const source = fs.readFileSync("c.js", "utf-8");

// === Parse AST ===
const ast = parser.parse(source, {
  sourceType: "module",
  plugins: ["dynamicImport"]
});

let stringConstantsFunction = null;
let stringDecodeFunction = null;
let shuffleNode = null;

// ==========================
// 1. Find string array
// ==========================
traverse(ast, {
  FunctionDeclaration(path) {
    const body = path.node.body.body;
    const first = body[0];

    if (
      first?.type === "VariableDeclaration" &&
      first.declarations[0]?.init?.type === "ArrayExpression" &&
      first.declarations[0].init.elements.every(e => t.isStringLiteral(e))
    ) {
      stringConstantsFunction = path.node;
    }
  }
});

// ==========================
// 2. Find shuffle IIFE
// ==========================
traverse(ast, {
  ExpressionStatement(path) {
    const expr = path.node.expression;

    if (
      expr?.type === "CallExpression" &&
      expr.callee.type === "FunctionExpression"
    ) {
      const hasWhile = expr.callee.body.body.some(n =>
        n.type === "WhileStatement" &&
        n.test.type === "UnaryExpression" &&
        n.test.operator === "!" &&
        n.test.argument.type === "UnaryExpression"
      );

      if (hasWhile) {
        shuffleNode = path.node;
      }
    }
  }
});

// ==========================
// 3. Find decode function
// ==========================
traverse(ast, {
  FunctionDeclaration(path) {
    const first = path.node.body.body[0];

    if (
      first?.type === "VariableDeclaration" &&
      first.declarations[0]?.init?.type === "CallExpression" &&
      first.declarations[0].init.callee.name === stringConstantsFunction?.id.name
    ) {
      stringDecodeFunction = path.node;
    }
  }
});

// ==========================
// 4. Build VM decoder
// ==========================
const deobfAst = parser.parse("", { sourceType: "module" });

deobfAst.program.body.push(
  stringConstantsFunction,
  stringDecodeFunction,
  shuffleNode
);

// export decoder
deobfAst.program.body.push(
  parser.parse(
    `module.exports = ${stringDecodeFunction.id.name};`,
    { sourceType: "module" }
  ).program.body[0]
);

const { code: deobfCode } = generate(deobfAst, { compact: true });

const ctx = { module: {} };
vm.createContext(ctx);
vm.runInContext(deobfCode, ctx);

const decodeString = ctx.module.exports;

// ==========================
// 5. Replace obfuscated calls
// ==========================
traverse(ast, {
  CallExpression(path) {
    const [first, second] = path.node.arguments;

    if (
      t.isNumericLiteral(first) &&
      first.extra?.raw?.startsWith("0x") &&
      t.isStringLiteral(second)
    ) {
      try {
        const val = decodeString(first.value, second.value);
        path.replaceWith(t.stringLiteral(val));
      } catch (e) {
        // ignore failures
      }
    }
  }
});

// ==========================
// 6. Constant folding (strings) — multi-pass
// ==========================
for (let pass = 0; pass < 5; pass++) {
  let changed = false;
  traverse(ast, {
    BinaryExpression(path) {
      if (
        path.node.operator === "+" &&
        t.isStringLiteral(path.node.left) &&
        t.isStringLiteral(path.node.right)
      ) {
        path.replaceWith(
          t.stringLiteral(path.node.left.value + path.node.right.value)
        );
        changed = true;
      }
    }
  });
  if (!changed) break;
}

// ==========================
// 7. Evaluate numeric expressions
// ==========================
traverse(ast, {
  Expression(path) {
    if (path.node._done) return;

    const evaled = path.evaluate();

    if (evaled.confident && typeof evaled.value === "number") {
      const newNode = t.numericLiteral(evaled.value);
      newNode._done = true;
      path.replaceWith(newNode);
    }
  }
});

// ==========================
// 8. Resolve control-flow flattening proxy object
// ==========================
(function resolveCFObject() {
  let cfName = null;
  const cfProps = {};

  traverse(ast, {
    ObjectExpression(path) {
      if (path.node.properties.length < 15) return;

      let name = null;
      if (path.parentPath.isVariableDeclarator())
        name = path.parentPath.node.id?.name;
      if (!name) return;

      const resolved = {};
      for (const prop of path.node.properties) {
        if (!t.isObjectProperty(prop)) continue;
        const key = t.isStringLiteral(prop.key)
          ? prop.key.value
          : t.isIdentifier(prop.key)
            ? prop.key.name
            : null;
        if (!key) continue;

        if (t.isStringLiteral(prop.value)) {
          resolved[key] = { type: "string", value: prop.value.value };
        } else if (t.isNumericLiteral(prop.value)) {
          resolved[key] = { type: "number", value: prop.value.value };
        } else if (t.isFunctionExpression(prop.value)) {
          const body = prop.value.body.body;
          if (body.length !== 1 || !t.isReturnStatement(body[0])) continue;
          const ret = body[0].argument;
          const params = prop.value.params.map((p) => p.name);

          if (t.isBinaryExpression(ret) || t.isLogicalExpression(ret)) {
            resolved[key] = { type: "binary", op: ret.operator };
          } else if (t.isCallExpression(ret)) {
            if (t.isIdentifier(ret.callee) && params.includes(ret.callee.name)) {
              const calleeIdx = params.indexOf(ret.callee.name);
              const argIdxs = ret.arguments
                .map((a) =>
                  t.isIdentifier(a) && params.includes(a.name)
                    ? params.indexOf(a.name)
                    : -1
                )
                .filter((i) => i >= 0);
              resolved[key] = { type: "call", calleeIdx, argIdxs };
            }
          }
        }
      }

      if (Object.keys(resolved).length > 15) {
        cfName = name;
        Object.assign(cfProps, resolved);
        path.stop();
      }
    },
  });

  if (!cfName) return;

  traverse(ast, {
    CallExpression(path) {
      const callee = path.node.callee;
      if (!t.isMemberExpression(callee)) return;
      if (!t.isIdentifier(callee.object, { name: cfName })) return;

      const key = callee.computed
        ? t.isStringLiteral(callee.property)
          ? callee.property.value
          : null
        : t.isIdentifier(callee.property)
          ? callee.property.name
          : null;
      if (!key || !cfProps[key]) return;

      const info = cfProps[key];
      const args = path.node.arguments;

      if (info.type === "binary") {
        if (args.length >= 2) {
          if (["&&", "||"].includes(info.op)) {
            path.replaceWith(t.logicalExpression(info.op, args[0], args[1]));
          } else {
            path.replaceWith(t.binaryExpression(info.op, args[0], args[1]));
          }
        }
      } else if (info.type === "call") {
        const calleeArg = args[info.calleeIdx];
        const callArgs = info.argIdxs.map((i) => args[i]);
        if (calleeArg) {
          path.replaceWith(t.callExpression(calleeArg, callArgs));
        }
      }
    },
    MemberExpression(path) {
      if (
        path.parentPath.isCallExpression() &&
        path.parentPath.node.callee === path.node
      )
        return;
      if (!t.isIdentifier(path.node.object, { name: cfName })) return;

      const key = path.node.computed
        ? t.isStringLiteral(path.node.property)
          ? path.node.property.value
          : null
        : t.isIdentifier(path.node.property)
          ? path.node.property.name
          : null;
      if (!key || !cfProps[key]) return;

      const info = cfProps[key];
      if (info.type === "string") {
        path.replaceWith(t.stringLiteral(info.value));
      } else if (info.type === "number") {
        path.replaceWith(t.numericLiteral(info.value));
      }
    },
  });
})();

// ==========================
// 9. Evaluate numeric binary expressions (after CF inlining)
// ==========================
for (let pass = 0; pass < 3; pass++) {
  let changed = false;
  traverse(ast, {
    BinaryExpression(path) {
      const { left, right, operator } = path.node;
      if (!t.isNumericLiteral(left) || !t.isNumericLiteral(right)) return;
      const l = left.value, r = right.value;
      let result;
      switch (operator) {
        case "+":  result = l + r;   break;
        case "-":  result = l - r;   break;
        case "*":  result = l * r;   break;
        case "/":  result = l / r;   break;
        case "^":  result = l ^ r;   break;
        case "%":  result = l % r;   break;
        case ">>": result = l >> r;  break;
        case "<<": result = l << r;  break;
        default: return;
      }
      path.replaceWith(t.numericLiteral(result));
      changed = true;
    },
  });
  if (!changed) break;
}

// ==========================
// 10. Resolve String.fromCharCode(N) → string literal
// ==========================
traverse(ast, {
  CallExpression(path) {
    const callee = path.node.callee;
    if (!t.isMemberExpression(callee)) return;

    const isStr = t.isIdentifier(callee.object, { name: "String" });
    if (!isStr) return;

    const prop = callee.computed
      ? t.isStringLiteral(callee.property)
        ? callee.property.value
        : null
      : t.isIdentifier(callee.property)
        ? callee.property.name
        : null;
    if (prop !== "fromCharCode") return;
    if (path.node.arguments.length !== 1) return;

    const arg = path.node.arguments[0];
    if (t.isNumericLiteral(arg)) {
      path.replaceWith(t.stringLiteral(String.fromCharCode(arg.value)));
    }
  },
});

// ==========================
// 11. Final string folding
// ==========================
for (let pass = 0; pass < 5; pass++) {
  let changed = false;
  traverse(ast, {
    BinaryExpression(path) {
      if (
        path.node.operator === "+" &&
        t.isStringLiteral(path.node.left) &&
        t.isStringLiteral(path.node.right)
      ) {
        path.replaceWith(
          t.stringLiteral(path.node.left.value + path.node.right.value)
        );
        changed = true;
      }
    }
  });
  if (!changed) break;
}

// ==========================
// 12. Output result
// ==========================
const output = generate(ast, { comments: false }).code;

fs.writeFileSync("output.js", output);

console.error("Deobfuscation complete → output.js");