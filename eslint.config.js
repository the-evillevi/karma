import tseslint from "typescript-eslint";

const allowedComments = [
  /^\s*@vitest-environment \w+\s*$/,
  /^\/ <reference types="[^"]+" \/>$/,
];

const noComments = {
  meta: {
    type: "suggestion",
    fixable: "code",
    messages: {
      noComments:
        "Comments are not allowed. The code is the documentation: rename or extract until it explains itself.",
    },
    schema: [],
  },
  create(context) {
    const source = context.sourceCode;
    return {
      Program() {
        for (const comment of source.getAllComments()) {
          if (allowedComments.some((pattern) => pattern.test(comment.value))) {
            continue;
          }
          context.report({
            loc: comment.loc,
            messageId: "noComments",
            fix(fixer) {
              const text = source.text;
              let start = comment.range[0];
              let end = comment.range[1];
              while (start > 0 && /[ \t]/.test(text[start - 1])) start--;
              const ownLine = start === 0 || text[start - 1] === "\n";
              if (ownLine && text[end] === "\n") end++;
              return fixer.removeRange([start, end]);
            },
          });
        }
      },
    };
  },
};

const noEffects = {
  selector:
    "MemberExpression[object.name='React'][property.name=/^use(Layout)?Effect$/]",
  message:
    "No effects in app code. Derive during render, handle it in the event, or subscribe with useSyncExternalStore.",
};

function possibleValues(node) {
  switch (node.type) {
    case "ChainExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
      return possibleValues(node.expression);
    case "ConditionalExpression":
      return [node.consequent, node.alternate].flatMap(possibleValues);
    case "LogicalExpression":
      return node.operator === "&&"
        ? possibleValues(node.right)
        : [node.left, node.right].flatMap(possibleValues);
    default:
      return [node];
  }
}

function nameOf(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "CallExpression") return nameOf(node.callee);
  if (node.type === "MemberExpression" && !node.computed) {
    return node.property.name;
  }
  return "";
}

const noMoneyMath = {
  meta: {
    type: "problem",
    messages: {
      moneyMath:
        "Money is calculated in src/domain. Move this calculation there and call it.",
    },
    schema: [],
  },
  create(context) {
    const isMoney = (node) => /(^c|C)ents$/.test(nameOf(node));
    function check(node) {
      if (!/^[-+*/]=?$/.test(node.operator)) return;
      if ([node.left, node.right].flatMap(possibleValues).some(isMoney)) {
        context.report({ node, messageId: "moneyMath" });
      }
    }
    return { BinaryExpression: check, AssignmentExpression: check };
  },
};

const accountType =
  "TSTypeReference[typeName.name=/^(Order|ClosedSale|Comanda)$/]";
const declaredAccountTypes = [
  `> TSTypeParameterInstantiation ${accountType}`,
  `> TSAsExpression > ${accountType}`,
  `> TSAsExpression > .typeAnnotation ${accountType}`,
]
  .map((path) => `CallExpression[callee.name='useState'] ${path}`)
  .join(", ");

const noStaleCopies = {
  meta: {
    type: "problem",
    messages: {
      staleCopy:
        "This copy goes stale when another tab changes it. Keep its id or version and read the current one from the state.",
    },
    schema: [],
  },
  create(context) {
    function storedValues(node) {
      return possibleValues(node).flatMap((value) => {
        if (value.type === "ArrowFunctionExpression") {
          return storedValues(value.body);
        }
        if (value.type === "ObjectExpression") {
          return value.properties.flatMap((property) =>
            storedValues(property.value ?? property.argument),
          );
        }
        return [value];
      });
    }
    function isAccount(node) {
      if (node.type === "CallExpression") return false;
      if (node.type === "MemberExpression" && node.computed) {
        return /^(orders|comandas)$/.test(nameOf(node.object));
      }
      return /^(order|account|sale|comanda)$/.test(nameOf(node));
    }
    return {
      "CallExpression[callee.name='useState']"(node) {
        if (node.arguments.flatMap(storedValues).some(isAccount)) {
          context.report({ node, messageId: "staleCopy" });
        }
      },
      [declaredAccountTypes](node) {
        const { parent } = node;
        const field =
          parent.type === "TSIndexedAccessType" &&
          parent.indexType.literal?.value;
        if (!field || field === "sale") {
          context.report({ node, messageId: "staleCopy" });
        }
      },
    };
  },
};

const nativeRadios = {
  selector: "JSXAttribute[name.name='role'] Literal[value='radio']",
  message:
    'Use <Choice> or <input type="radio">, which already answers to the arrow keys.',
};

const karma = {
  rules: {
    "no-comments": noComments,
    "no-money-math": noMoneyMath,
    "no-stale-copies": noStaleCopies,
  },
};

const ownCode = ["**/*.{ts,tsx}"];
const vendoredUi = ["src/components/ui/**"];

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "dist-preview/**",
      "playwright-report/**",
      "test-results/**",
      "node_modules/**",
      "design/**",
      "src/**/*.jsx",
      "src/**/*.js",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    files: ["src/app/**/*.{ts,tsx}"],
    plugins: { karma },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              importNames: ["useEffect", "useLayoutEffect"],
              message:
                "No effects in app code. Derive during render, handle it in the event, or subscribe with useSyncExternalStore.",
            },
          ],
        },
      ],
      "no-restricted-syntax": ["error", noEffects, nativeRadios],
      "karma/no-money-math": "error",
      "karma/no-stale-copies": "error",
    },
  },
  {
    files: ownCode,
    ignores: vendoredUi,
    plugins: { karma },
    rules: { "karma/no-comments": "error" },
  },
  {
    files: ["src/components/ui/**/*.test.tsx"],
    plugins: { karma },
    rules: { "karma/no-comments": "error" },
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
);
