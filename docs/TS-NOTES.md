# TypeScript, starting from JavaScript

TypeScript is your JavaScript plus **labels** that say what kind of value goes where.
A checker reads the labels before the code runs, then removes them.

## 1. A label on a variable

JavaScript lets this through:

```js
function double(amount) {
  return amount * 2;
}
double('500'); // 1000
double('abc'); // NaN, and nobody complains
```

TypeScript: add `: type` after the name.

```ts
function double(amount: number): number {
//                     ^ what comes in   ^ what goes out
  return amount * 2;
}
double('abc'); // error before running: a string is not a number
```

## 2. A label for an object

In JavaScript you have to remember what is inside an object:

```js
const line = { account: 'bank', side: 'debit', amount: 500n };
```

An `interface` writes that shape down once (from `ledger.ts`):

```ts
interface Line {
  account: string;
  side: string;
  amount: bigint;
}

function show(line: Line) {
  line.amout; // error: did you mean "amount"?
}
```

JavaScript would give you `undefined` here and carry on.

## 3. "Only one of these words"

`side: string` still allows `'debti'`. So list the allowed values with `|`, read it as "or":

```ts
type Side = 'debit' | 'credit';

const a: Side = 'debit'; // fine
const b: Side = 'debti'; // error
```

This is called a **union**. `PaymentState` in `paymentState.ts` is the same thing with five words.

## 4. A number that is not just any number

500 rupees and 500 paise are both `500n` to JavaScript. We want a separate kind called `Paise` (from `money.ts`):

```ts
type Paise = bigint & { readonly __brand: 'Paise' };
```

Read it as: "a bigint that `paise()` has checked". While running it is still a plain bigint.

| | Type `Paise` | Function `paise()` |
|---|---|---|
| Checked by | TypeScript (`tsc`), before the code runs | our code, while it runs |
| Looks at | the label | the actual value |

```ts
const x: Paise = 500n;                     // error: never checked
const y: Paise = paise(500n);              // fine
const sum = paise(100n) + paise(200n);     // plain bigint: maths drops the label
const total = paise(sum);                  // Paise again
```

## 5. Two symbols you will see

| Code | Meaning | In JavaScript terms |
|---|---|---|
| `rows[0]?.id` | if there is no row, give `undefined` | same as JavaScript |
| `rows[0]!` | "trust me, it is there" | nothing, it only silences the checker |

## Remember

Labels are gone when the code runs. So a request from outside can still send anything,
and that is why we check it with `zod`.
