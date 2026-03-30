#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as _parser from "@babel/parser";
import _traverse from "@babel/traverse";
import * as t from "@babel/types";

const parse = _parser.parse;
const traverse = _traverse.default || _traverse;

function makeBtoa() {
  if (typeof globalThis.btoa === "function") {
    return globalThis.btoa.bind(globalThis);
  }
  return (value) => Buffer.from(String(value), "binary").toString("base64");
}

function evalBinary(operator, left, right) {
  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return left / right;
    case "%":
      return left % right;
    case "**":
      return left ** right;
    case "^":
      return left ^ right;
    case "|":
      return left | right;
    case "&":
      return left & right;
    case "<<":
      return left << right;
    case ">>":
      return left >> right;
    case ">>>":
      return left >>> right;
    case "==":
      return left == right;
    case "===":
      return left === right;
    case "!=":
      return left != right;
    case "!==":
      return left !== right;
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
    default:
      throw new Error(`Unsupported binary operator: ${operator}`);
  }
}

function evalUnary(operator, value) {
  switch (operator) {
    case "!":
      return !value;
    case "+":
      return +value;
    case "-":
      return -value;
    case "~":
      return ~value;
    default:
      throw new Error(`Unsupported unary operator: ${operator}`);
  }
}

function createFunction(fnNode, closureEnv, evaluate) {
  if (!t.isBlockStatement(fnNode.body)) {
    throw new Error("Arrow functions with expression bodies are not supported");
  }

  const statements = fnNode.body.body;
  if (
    statements.length !== 1 ||
    !t.isReturnStatement(statements[0]) ||
    !statements[0].argument
  ) {
    throw new Error("Only single-return helper functions are supported");
  }

  return (...args) => {
    const localEnv = new Map(closureEnv);
    for (let index = 0; index < fnNode.params.length; index++) {
      const param = fnNode.params[index];
      if (!t.isIdentifier(param)) {
        throw new Error("Only identifier params are supported");
      }
      localEnv.set(param.name, args[index]);
    }
    return evaluate(statements[0].argument, localEnv);
  };
}

function evaluate(node, env) {
  if (!node) return undefined;

  if (t.isStringLiteral(node)) return node.value;
  if (t.isNumericLiteral(node)) return node.value;
  if (t.isBooleanLiteral(node)) return node.value;
  if (t.isNullLiteral(node)) return null;

  if (t.isIdentifier(node)) {
    if (env.has(node.name)) return env.get(node.name);
    if (node.name === "undefined") return undefined;
    throw new Error(`Unknown identifier: ${node.name}`);
  }

  if (t.isParenthesizedExpression(node)) {
    return evaluate(node.expression, env);
  }

  if (t.isSequenceExpression(node)) {
    let value;
    for (const expr of node.expressions) {
      value = evaluate(expr, env);
    }
    return value;
  }

  if (t.isUnaryExpression(node)) {
    return evalUnary(node.operator, evaluate(node.argument, env));
  }

  if (t.isBinaryExpression(node)) {
    return evalBinary(
      node.operator,
      evaluate(node.left, env),
      evaluate(node.right, env)
    );
  }

  if (t.isLogicalExpression(node)) {
    if (node.operator === "&&") {
      return evaluate(node.left, env) && evaluate(node.right, env);
    }
    if (node.operator === "||") {
      return evaluate(node.left, env) || evaluate(node.right, env);
    }
    if (node.operator === "??") {
      return evaluate(node.left, env) ?? evaluate(node.right, env);
    }
    throw new Error(`Unsupported logical operator: ${node.operator}`);
  }

  if (t.isConditionalExpression(node)) {
    return evaluate(node.test, env)
      ? evaluate(node.consequent, env)
      : evaluate(node.alternate, env);
  }

  if (t.isArrayExpression(node)) {
    return node.elements.map((element) => {
      if (!element) return undefined;
      if (t.isSpreadElement(element)) {
        throw new Error("Spread in arrays is not supported");
      }
      return evaluate(element, env);
    });
  }

  if (t.isObjectExpression(node)) {
    const objectValue = {};
    for (const prop of node.properties) {
      if (!t.isObjectProperty(prop)) {
        throw new Error("Only plain object properties are supported");
      }
      if (prop.computed) {
        throw new Error("Computed object keys are not supported");
      }

      let key;
      if (t.isIdentifier(prop.key)) {
        key = prop.key.name;
      } else if (t.isStringLiteral(prop.key)) {
        key = prop.key.value;
      } else {
        throw new Error("Unsupported object key type");
      }

      if (t.isFunctionExpression(prop.value) || t.isArrowFunctionExpression(prop.value)) {
        objectValue[key] = createFunction(prop.value, env, evaluate);
      } else {
        objectValue[key] = evaluate(prop.value, env);
      }
    }
    return objectValue;
  }

  if (t.isMemberExpression(node)) {
    const objectValue = evaluate(node.object, env);
    const propertyValue = node.computed
      ? evaluate(node.property, env)
      : t.isIdentifier(node.property)
        ? node.property.name
        : undefined;

    if (propertyValue === undefined) {
      throw new Error("Unsupported member property type");
    }
    return objectValue[propertyValue];
  }

  if (t.isCallExpression(node)) {
    const callee = evaluate(node.callee, env);
    const args = node.arguments.map((arg) => {
      if (t.isSpreadElement(arg)) {
        throw new Error("Spread arguments are not supported");
      }
      return evaluate(arg, env);
    });
    if (typeof callee !== "function") {
      throw new Error("Call target is not a function");
    }
    return callee(...args);
  }

  throw new Error(`Unsupported AST node: ${node.type}`);
}

function keyName(node) {
  if (t.isIdentifier(node)) return node.name;
  if (t.isStringLiteral(node)) return node.value;
  return null;
}

function expressionUsesIdentifier(path, name) {
  let found = false;
  path.traverse({
    Identifier(innerPath) {
      if (innerPath.node.name === name) {
        found = true;
        innerPath.stop();
      }
    },
  });
  return found;
}

function objectPropertyKeys(objectExpr) {
  const keys = new Set();
  for (const prop of objectExpr.properties) {
    if (!t.isObjectProperty(prop)) continue;
    const key = keyName(prop.key);
    if (key) keys.add(key);
  }
  return keys;
}

function isFingerprintShape(objectExpr) {
  const keys = objectPropertyKeys(objectExpr);
  return ["p", "w", "s", "h", "b", "d"].every((k) => keys.has(k));
}

function isExtractableValue(value) {
  return typeof value === "string" || typeof value === "number";
}

function tryEvaluateInScope(scopePath, node) {
  try {
    return evaluate(node, createEnvFromI(scopePath));
  } catch {
    return undefined;
  }
}

function findAssignmentPath(ast, targetName) {
  let preferred = null;
  let fallback = null;

  let found = null;
  traverse(ast, {
    AssignmentExpression(path) {
      if (!t.isIdentifier(path.node.left, { name: targetName })) return;

      const value = tryEvaluateInScope(path, path.node.right);
      if (!isExtractableValue(value)) return;

      const usesI = expressionUsesIdentifier(path.get("right"), "I");
      if (usesI) {
        preferred = path;
        path.stop();
        return;
      }

      if (!fallback) {
        fallback = path;
      }
    },
  });
  found = preferred || fallback;
  return found;
}

function findSPropertyPath(ast) {
  let preferred = null;
  let withI = null;
  let fallback = null;

  traverse(ast, {
    ObjectProperty(path) {
      if (keyName(path.node.key) !== "S") return;
      const usesI = expressionUsesIdentifier(path.get("value"), "I");
      const parentObject = path.parentPath;
      const inFingerprintObj =
        parentObject.isObjectExpression() && isFingerprintShape(parentObject.node);

      if (inFingerprintObj) {
        preferred = path;
        return;
      }
      if (usesI && !withI) {
        withI = path;
      }
      if (!fallback) {
        fallback = path;
      }
    },
  });
  return preferred || withI || fallback;
}

function createEnvFromI(scopePath) {
  const env = new Map();
  env.set("String", String);
  env.set("btoa", makeBtoa());

  const iBinding = scopePath.scope.getBinding("I");
  if (!iBinding || !iBinding.path.isVariableDeclarator()) {
    return env;
  }
  if (!t.isObjectExpression(iBinding.path.node.init)) {
    return env;
  }

  const iValue = evaluate(iBinding.path.node.init, env);
  env.set("I", iValue);
  return env;
}

function loadZInput(zArg) {
  if (!zArg) return null;
  const raw = existsSync(zArg) ? readFileSync(zArg, "utf8") : zArg;
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Z input must be a JSON object");
  }
  return parsed;
}

export function extractGZFromSource(source, zArg) {
  const Z = loadZInput(zArg);

  const ast = parse(source, {
    sourceType: "unambiguous",
    plugins: ["dynamicImport"],
  });

  const aPath = findAssignmentPath(ast, "a");
  const kPath = findAssignmentPath(ast, "k");
  const sPath = findSPropertyPath(ast);
  if (!aPath || !kPath || !sPath) {
    throw new Error("Could not find required a/k/S nodes");
  }

  const env = createEnvFromI(aPath);
  const a = evaluate(aPath.node.right, env);
  const k = evaluate(kPath.node.right, env);
  const S = evaluate(sPath.node.value, env);
  const G = `${k}${a}`;

  if (Z) {
    Z.S = S;
  }

  return Z ? { G, Z, k, a, S } : { G, S, k, a };
}

export function extractGZFromFile(inputPath = "output.js", zArg) {
  const source = readFileSync(inputPath, "utf8");
  return extractGZFromSource(source, zArg);
}

function main() {
  const inputPath = process.argv[2] || "output.js";
  const zArg = process.argv[3];
  const output = extractGZFromFile(inputPath, zArg);
  console.log(JSON.stringify(output, null, 2));
}

const isCliEntry =
  !!process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliEntry) {
  main();
}
