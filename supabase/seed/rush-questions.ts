/**
 * Output Rush questions (decision D20): a short snippet and what it prints.
 * All original. "Error" means the snippet does not compile or crashes.
 *
 * Java and C++ snippets are shown as the body of `main` (with `using namespace
 * std;` and the usual includes for C++) unless they define a function.
 * JavaScript answers are checked by running them (rush-questions.test.ts).
 */

export type RushLanguage = "python" | "javascript" | "java" | "cpp";

export interface RushQuestionDef {
  slug: string;
  language: RushLanguage;
  difficulty: "easy" | "medium" | "hard";
  code: string;
  /** Exactly what the snippet prints (lines joined with \n), or "Error". */
  answer: string;
  /** Three plausible wrong answers. */
  wrong: [string, string, string];
}

const py = (
  slug: string,
  difficulty: RushQuestionDef["difficulty"],
  code: string,
  answer: string,
  wrong: [string, string, string],
): RushQuestionDef => ({ slug: `py-${slug}`, language: "python", difficulty, code, answer, wrong });
const js = (
  slug: string,
  difficulty: RushQuestionDef["difficulty"],
  code: string,
  answer: string,
  wrong: [string, string, string],
): RushQuestionDef => ({
  slug: `js-${slug}`,
  language: "javascript",
  difficulty,
  code,
  answer,
  wrong,
});
const java = (
  slug: string,
  difficulty: RushQuestionDef["difficulty"],
  code: string,
  answer: string,
  wrong: [string, string, string],
): RushQuestionDef => ({ slug: `java-${slug}`, language: "java", difficulty, code, answer, wrong });
const cpp = (
  slug: string,
  difficulty: RushQuestionDef["difficulty"],
  code: string,
  answer: string,
  wrong: [string, string, string],
): RushQuestionDef => ({ slug: `cpp-${slug}`, language: "cpp", difficulty, code, answer, wrong });

export const RUSH_QUESTIONS: RushQuestionDef[] = [
  // ---- Python ---------------------------------------------------------------
  py("neg-index", "easy", "x = [1, 2, 3]\nprint(x[-1] * 2)", "6", ["2", "-2", "Error"]),
  py("str-repeat", "easy", 'print("ab" * 3)', "ababab", ["ab3", "ab ab ab", "Error"]),
  py("floor-div", "easy", "print(7 // 2)", "3", ["3.5", "4", "3.0"]),
  py("len-str", "easy", 's = "hello"\nprint(len(s))', "5", ["4", "6", "Error"]),
  py("slice", "easy", 's = "python"\nprint(s[1:4])', "yth", ["pyt", "ytho", "ython"]),
  py("bool-sum", "easy", "print(True + True)", "2", ["True", "1", "Error"]),
  py("append-list", "easy", "a = [1, 2]\na.append([3])\nprint(len(a))", "3", ["4", "2", "Error"]),
  py("list-repeat", "easy", "x = [0] * 3\nx[1] += 5\nprint(x)", "[0, 5, 0]", [
    "[5, 5, 5]",
    "[0, 0, 0]",
    "Error",
  ]),
  py("neg-mod", "medium", "print(-7 % 3)", "2", ["-1", "1", "-2"]),
  py(
    "default-list",
    "medium",
    "def add(x, items=[]):\n    items.append(x)\n    return items\n\nadd(1)\nprint(add(2))",
    "[1, 2]",
    ["[2]", "[1]", "Error"],
  ),
  py("alias", "medium", "a = [1, 2, 3]\nb = a\nb.append(4)\nprint(len(a))", "4", [
    "3",
    "1",
    "Error",
  ]),
  py("bankers-round", "medium", "print(round(2.5), round(3.5))", "2 4", ["3 4", "2 3", "3 3"]),
  py("dict-order", "medium", 'd = {"b": 1, "a": 2}\nd["c"] = 3\nprint(list(d)[0])', "b", [
    "a",
    "c",
    "1",
  ]),
  py("str-immutable", "medium", 's = "cat"\ns[0] = "b"\nprint(s)', "Error", ["bat", "cat", "b"]),
  py("range-step", "medium", "print(list(range(10, 0, -3)))", "[10, 7, 4, 1]", [
    "[10, 7, 4]",
    "[9, 6, 3]",
    "[10, 7, 4, 1, -2]",
  ]),
  py("chained-compare", "medium", "print(1 < 3 > 2)", "True", ["False", "Error", "2"]),
  py("sort-key", "medium", 'words = ["bb", "a", "ccc"]\nprint(sorted(words, key=len)[-1])', "ccc", [
    "bb",
    "a",
    "Error",
  ]),
  py("fstring-pad", "medium", 'n = 7\nprint(f"{n:03d}")', "007", ["7", "700", "0.07"]),
  py(
    "late-binding",
    "hard",
    "fs = [lambda: i for i in range(3)]\nprint(sum(f() for f in fs))",
    "6",
    ["3", "0", "Error"],
  ),
  py(
    "shared-rows",
    "hard",
    "grid = [[0] * 2] * 2\ngrid[0][0] = 1\nprint(grid)",
    "[[1, 0], [1, 0]]",
    ["[[1, 0], [0, 0]]", "[[1, 1], [0, 0]]", "Error"],
  ),
  py("generator-once", "hard", "g = (x * x for x in range(4))\nprint(sum(g), sum(g))", "14 0", [
    "14 14",
    "0 14",
    "Error",
  ]),
  py(
    "finally-return",
    "hard",
    "def f():\n    try:\n        return 1\n    finally:\n        return 2\n\nprint(f())",
    "2",
    ["1", "None", "Error"],
  ),

  // ---- JavaScript -----------------------------------------------------------
  js("plus-string", "easy", 'console.log(1 + "2");', "12", ["3", "1 2", "NaN"]),
  js("minus-string", "easy", 'console.log("5" - 2);', "3", ["52", "NaN", "Error"]),
  js("push-length", "easy", "const a = [1, 2, 3];\na.push(4);\nconsole.log(a.length);", "4", [
    "3",
    "5",
    "Error",
  ]),
  js("loose-strict", "easy", 'console.log(1 == "1", 1 === "1");', "true false", [
    "true true",
    "false false",
    "false true",
  ]),
  js("template", "easy", "const n = 3;\nconsole.log(`n=${n * 2}`);", "n=6", [
    "n=3",
    "n=32",
    "n=${n * 2}",
  ]),
  js("const-assign", "easy", "const x = 1;\nx = 2;\nconsole.log(x);", "Error", [
    "1",
    "2",
    "undefined",
  ]),
  js("slice", "easy", 'console.log("coding".slice(1, 3));', "od", ["cod", "odi", "co"]),
  js("parse-int", "easy", 'console.log(parseInt("42px") + 1);', "43", ["NaN", "421", "Error"]),
  js("typeof-null", "medium", "console.log(typeof null);", "object", [
    "null",
    "undefined",
    "Error",
  ]),
  js("default-sort", "medium", 'console.log([10, 9, 1].sort().join(","));', "1,10,9", [
    "1,9,10",
    "10,9,1",
    "9,10,1",
  ]),
  js("nan", "medium", "console.log(NaN === NaN);", "false", ["true", "NaN", "Error"]),
  js("array-plus", "medium", "console.log([1, 2] + [3]);", "1,23", ["1,2,3", "6", "Error"]),
  js("var-hoist", "medium", "console.log(x);\nvar x = 5;", "undefined", ["5", "null", "Error"]),
  js("let-tdz", "medium", "console.log(y);\nlet y = 5;", "Error", ["undefined", "5", "null"]),
  js(
    "let-loop",
    "medium",
    'const fs = [];\nfor (let i = 0; i < 3; i++) fs.push(() => i);\nconsole.log(fs.map((f) => f()).join(""));',
    "012",
    ["333", "222", "000"],
  ),
  js("or-nullish", "medium", 'console.log(0 || "none", 0 ?? "none");', "none 0", [
    "0 0",
    "none none",
    "0 none",
  ]),
  js(
    "object-keys",
    "medium",
    'const o = {};\no[1] = "a";\no["1"] = "b";\nconsole.log(Object.keys(o).length);',
    "1",
    ["2", "0", "Error"],
  ),
  js("float-sum", "medium", "console.log(0.1 + 0.2 === 0.3);", "false", ["true", "NaN", "Error"]),
  js("holes", "medium", "const a = [1, 2, 3];\na[5] = 6;\nconsole.log(a.length);", "6", [
    "4",
    "5",
    "Error",
  ]),
  js(
    "var-loop",
    "hard",
    'const fs = [];\nfor (var i = 0; i < 3; i++) fs.push(() => i);\nconsole.log(fs.map((f) => f()).join(""));',
    "333",
    ["012", "222", "Error"],
  ),
  js(
    "event-loop",
    "hard",
    'console.log("a");\nsetTimeout(() => console.log("b"), 0);\nPromise.resolve().then(() => console.log("c"));\nconsole.log("d");',
    "a\nd\nc\nb",
    ["a\nd\nb\nc", "a\nc\nd\nb", "a\nb\nc\nd"],
  ),
  js("map-parseint", "hard", 'console.log(["1", "2", "3"].map(parseInt).join(","));', "1,NaN,NaN", [
    "1,2,3",
    "1,NaN,3",
    "NaN,NaN,NaN",
  ]),

  // ---- Java (body of main) --------------------------------------------------
  java("int-div", "easy", "int a = 7, b = 2;\nSystem.out.println(a / b);", "3", [
    "3.5",
    "4",
    "3.0",
  ]),
  java("sum-then-concat", "easy", 'System.out.println(1 + 2 + "3");', "33", ["123", "6", "Error"]),
  java("out-of-bounds", "easy", "int[] a = new int[3];\nSystem.out.println(a[3]);", "Error", [
    "0",
    "null",
    "3",
  ]),
  java("ternary", "easy", 'int n = 4;\nSystem.out.println(n % 2 == 0 ? "even" : "odd");', "even", [
    "odd",
    "true",
    "Error",
  ]),
  java(
    "reverse",
    "easy",
    'StringBuilder sb = new StringBuilder("code");\nSystem.out.println(sb.reverse());',
    "edoc",
    ["code", "c", "Error"],
  ),
  java("concat-first", "medium", 'System.out.println("1" + 2 + 3);', "123", ["15", "33", "6"]),
  java("char-increment", "medium", "char c = 'a';\nc++;\nSystem.out.println(c);", "b", [
    "98",
    "a",
    "Error",
  ]),
  java(
    "default-boolean",
    "medium",
    "boolean[] f = new boolean[2];\nSystem.out.println(f[1]);",
    "false",
    ["true", "null", "Error"],
  ),
  java(
    "string-identity",
    "hard",
    'String a = "hi";\nString b = new String("hi");\nSystem.out.println((a == b) + " " + a.equals(b));',
    "false true",
    ["true true", "true false", "false false"],
  ),
  java("increments", "hard", "int i = 5;\nint j = i++ + ++i;\nSystem.out.println(j);", "12", [
    "11",
    "10",
    "13",
  ]),
  java("overflow", "hard", "int x = Integer.MAX_VALUE;\nx++;\nSystem.out.println(x < 0);", "true", [
    "false",
    "0",
    "Error",
  ]),

  // ---- C++ (body of main) ---------------------------------------------------
  cpp("int-div", "easy", "int a = 9, b = 4;\ncout << a / b << endl;", "2", ["2.25", "3", "2.0"]),
  cpp("bool-print", "easy", "cout << (3 > 2) << endl;", "1", ["true", "0", "Error"]),
  cpp("truncate", "easy", "double d = 3.99;\nint n = d;\ncout << n << endl;", "3", [
    "4",
    "3.99",
    "Error",
  ]),
  cpp("string-size", "easy", 'string s = "hello";\ns += "!";\ncout << s.size() << endl;', "6", [
    "5",
    "7",
    "Error",
  ]),
  cpp("reference", "medium", "int a = 1;\nint& r = a;\nr = 5;\ncout << a << endl;", "5", [
    "1",
    "0",
    "Error",
  ]),
  cpp(
    "by-value",
    "medium",
    "void bump(int x) { x++; }\n\nint main() {\n  int n = 1;\n  bump(n);\n  cout << n << endl;\n}",
    "1",
    ["2", "0", "Error"],
  ),
  cpp("char-math", "medium", "char c = 'A' + 2;\ncout << c << endl;", "C", ["67", "A2", "Error"]),
  cpp(
    "vector-back",
    "medium",
    "vector<int> v = {1, 2};\nv.push_back(3);\ncout << v.size() << v.back() << endl;",
    "33",
    ["23", "32", "3 3"],
  ),
  cpp(
    "short-circuit",
    "medium",
    'int x = 0;\nif (x != 0 && 10 / x > 1) cout << "big";\nelse cout << "safe";\ncout << endl;',
    "safe",
    ["big", "Error", "bigsafe"],
  ),
  cpp("negative-div", "hard", 'cout << -7 / 2 << " " << -7 % 2 << endl;', "-3 -1", [
    "-4 1",
    "-3 1",
    "-4 -1",
  ]),
];

/** Deterministic option order for a question: the right answer is not always first. */
export function rushOptions(q: RushQuestionDef): { options: string[]; answer: number } {
  let h = 2166136261;
  for (let i = 0; i < q.slug.length; i++) {
    h ^= q.slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const options = [q.answer, ...q.wrong];
  for (let i = options.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    const j = h % (i + 1);
    [options[i], options[j]] = [options[j]!, options[i]!];
  }
  return { options, answer: options.indexOf(q.answer) };
}
