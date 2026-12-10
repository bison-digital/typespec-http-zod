import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getOpenAPI3 } from "@typespec/openapi3";
import Ajv2020 from "ajv/dist/2020.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { compileFixture, type CompiledFixture } from "../support/compile-fixture.js";
import { componentsAt30 } from "../support/oas30.js";
import { typecheckEmitted } from "../support/typecheck-emitted.js";

/**
 * **An enum member renamed with `@encodedName("application/json", ...)` is that name on the wire.**
 * See `test/reference/enumnames.tsp`. From `@typespec/openapi3` 1.18 the document publishes each
 * member as its `application/json` encoded name, else its value, else its name, at every OpenAPI
 * version: `RETIRED: 2` renamed `"discontinued"` is the string `"discontinued"`, and `Binding`, whose
 * integer members are all renamed, is a string enum. A name for another media type is not read.
 *
 * **Each arm is paired with its opposite**: the encoded value accepted and the declared one refused,
 * over the same position, so neither a validator accepting everything nor one accepting nothing
 * passes. The expected values are written out here, not read back from the emitter, and every one is
 * also graded against the document openapi3 publishes from the same program.
 */

const reference = fileURLToPath(new URL("../reference", import.meta.url));

interface Mode {
	readonly label: string;
	readonly compiled: CompiledFixture;
	readonly schemas: Record<string, ZodType>;
	readonly byDocument: (component: string, value: unknown) => boolean;
}

async function graded(
	label: string,
	compiled: CompiledFixture,
	version: "3.0.0" | "3.1.0" | "3.2.0",
	sealed: boolean,
): Promise<Mode> {
	const schemas = (await import(join(compiled.outDir, "schemas.gen.ts"))) as Record<
		string,
		ZodType
	>;
	const [record] = await getOpenAPI3(compiled.program, {
		"openapi-versions": [version],
		"seal-object-schemas": sealed,
	});
	const document = JSON.parse(
		JSON.stringify(record !== undefined && !record.versioned ? record.document : {}),
	) as { components?: { schemas?: Record<string, unknown> } };
	const components =
		version === "3.0.0" ? componentsAt30(document, "response") : document.components;
	const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
	const byDocument = (component: string, value: unknown): boolean =>
		ajv.validate({ $ref: `#/components/schemas/${component}`, components }, value);
	return { label, compiled, schemas, byDocument };
}

let modes: Mode[];

beforeAll(async () => {
	modes = [
		await graded(
			"3.1 sealed",
			await compileFixture(reference, "enumnames", {
				outName: "enumnames-31-sealed",
				extraOptions: { "seal-object-schemas": true },
			}),
			"3.1.0",
			true,
		),
		await graded(
			"3.1 open",
			await compileFixture(reference, "enumnames", {
				outName: "enumnames-31-open",
				extraOptions: { "seal-object-schemas": false },
			}),
			"3.1.0",
			false,
		),
		await graded(
			"3.2 sealed",
			await compileFixture(reference, "enumnames", {
				outName: "enumnames-32-sealed",
				extraOptions: { "seal-object-schemas": true },
				openapiVersions: ["3.2.0"],
			}),
			"3.2.0",
			true,
		),
		await graded(
			"3.0 sealed",
			await compileFixture(reference, "enumnames", {
				outName: "enumnames-30-sealed",
				extraOptions: { "seal-object-schemas": true },
				openapiVersions: null,
			}),
			"3.0.0",
			true,
		),
		await graded(
			"3.0 open, compiled schemas",
			await compileFixture(reference, "enumnames", {
				outName: "enumnames-30-compiled",
				extraOptions: { "seal-object-schemas": false, "compile-schemas": true },
				openapiVersions: null,
			}),
			"3.0.0",
			false,
		),
	];
}, 300_000);

const book = (overrides: Record<string, unknown>): Record<string, unknown> => ({
	title: "Dune",
	stock: "inStock",
	shelf: 0,
	binding: "hardcover",
	...overrides,
});

/** Each value's verdict, written out, and the same verdict asked of the document. */
function expectVerdicts(
	component: string,
	cases: readonly (readonly [value: unknown, accepted: boolean])[],
): void {
	for (const { label, schemas, byDocument } of modes) {
		const schema = schemas[`${component.charAt(0).toLowerCase()}${component.slice(1)}Schema`];
		expect(schema, `${label} ${component}`).toBeDefined();
		for (const [value, accepted] of cases) {
			const where = `${label} ${component} ${JSON.stringify(value)}`;
			expect(schema?.safeParse(value).success, where).toBe(accepted);
			expect(byDocument(component, value), `${where}, the document`).toBe(accepted);
		}
	}
}

describe("an enum member's encoded name", () => {
	it("compiles without a diagnostic, at 3.0, 3.1 and 3.2", () => {
		for (const { label, compiled } of modes) {
			expect(compiled.diagnostics, label).toEqual([]);
		}
	});

	it("is the value of a string member, and of an integer member renamed to a string", () => {
		expectVerdicts("Book", [
			[book({ stock: "inStock" }), true],
			[book({ stock: "backorder" }), true],
			[book({ stock: "discontinued" }), true],
			// The declared value and the declared name, which the document no longer publishes.
			[book({ stock: "delayed" }), false],
			[book({ stock: 2 }), false],
			[book({ stock: "RETIRED" }), false],
		]);
	});

	it("is a string enum where every integer member is renamed", () => {
		expectVerdicts("Book", [
			[book({ binding: "hardcover" }), true],
			[book({ binding: "paperback" }), true],
			[book({ binding: 1 }), false],
			[book({ binding: "HARDCOVER" }), false],
		]);
	});

	it("is not read for another media type, nor where no member is renamed", () => {
		expectVerdicts("Book", [
			[book({ shelf: 0 }), true],
			[book({ shelf: 7 }), true],
			[book({ shelf: "upper" }), false],
			[book({ shelf: "7" }), false],
		]);
	});

	it("is the default filled in for a member a default names", () => {
		for (const { label, schemas } of modes) {
			const parsed = schemas.bookSchema?.safeParse(book({}));
			expect(parsed?.success, label).toBe(true);
			const data = parsed?.data as { restock?: unknown } | undefined;
			expect(data?.restock, label).toBe("discontinued");
		}
	});

	it("is the value a discriminated base dispatches on, a string member and an integer one renamed", () => {
		expectVerdicts("Copy", [
			[{ medium: "print", isbn: "0441013597" }, true],
			[{ medium: "ebook", url: "https://example.com/dune" }, true],
			[{ medium: "paper", isbn: "0441013597" }, false],
		]);
		expectVerdicts("PrintCopy", [
			[{ medium: "print", isbn: "0441013597" }, true],
			[{ medium: "paper", isbn: "0441013597" }, false],
		]);
		expectVerdicts("Hardback", [
			[{ binding: "hardcover", jacket: true }, true],
			[{ binding: 1, jacket: true }, false],
			[{ binding: "paperback", jacket: true }, false],
		]);
		expectVerdicts("Edition", [
			[{ binding: "paperback" }, true],
			[{ binding: 2 }, false],
		]);
		for (const { label, compiled } of modes) {
			const source = readFileSync(join(compiled.outDir, "schemas.gen.ts"), "utf8");
			// Dispatched, not left to the base's open object: the compiler keys an inherited dispatch
			// on the encoded value only when it is asked with the program.
			expect(source, label).toMatch(
				/z\.discriminatedUnion\("binding", \[hardbackSchema, softbackSchema\]\)/,
			);
			expect(source, label).toMatch(
				/z\.discriminatedUnion\("medium", \[printCopySchema, ebookSchema\]\)/,
			);
		}
	});

	it("is the value the contract type and the shared vocabulary name", () => {
		for (const { label, compiled } of modes) {
			const vocabularies = readFileSync(join(compiled.outDir, "vocabularies.gen.ts"), "utf8");
			expect(vocabularies, label).toContain('Stock: ["inStock", "backorder", "discontinued"]');
			expect(vocabularies, label).toContain('Binding: ["hardcover", "paperback"]');
			const contracts = readFileSync(join(compiled.outDir, "requests.gen.ts"), "utf8");
			expect(contracts, label).toContain(
				'export type Stock = "inStock" | "backorder" | "discontinued";',
			);
			expect(contracts, label).toContain('export type Binding = "hardcover" | "paperback";');
			expect(contracts, label).toMatch(/binding: "hardcover";/);
			const { output, failed } = typecheckEmitted(compiled.outDir);
			expect(output, label).toBe("");
			expect(failed, label).toBe(false);
		}
	});
});

/**
 * **Read from text by a route, and named by a default or an override, as the document publishes it.**
 * `routes.tsp` is compiled by this emitter alone, and its values are written out: a query, a header
 * and a form field are text, and a member renamed to a string that reads as a number - `Grade`'s
 * `"1"` - is that string, where reading the declared integer `10` turned the text into the number 1.
 */
describe("an enum member's encoded name, on a route", () => {
	const here = fileURLToPath(new URL(".", import.meta.url));
	let routes: CompiledFixture;
	let schemas: Record<string, ZodType>;
	let mixed: CompiledFixture;
	let mixedSchemas: Record<string, ZodType>;
	const parsed = (exported: string, value: unknown): unknown => {
		const result = schemas[exported]?.safeParse(value);
		return result?.success === true ? result.data : "refused";
	};

	beforeAll(async () => {
		routes = await compileFixture(here, "routes", { outName: "enumnames-routes" });
		schemas = (await import(join(routes.outDir, "schemas.gen.ts"))) as Record<string, ZodType>;
		mixed = await compileFixture(here, "mixed", { outName: "enumnames-mixed" });
		mixedSchemas = (await import(join(mixed.outDir, "schemas.gen.ts"))) as Record<string, ZodType>;
	}, 300_000);

	it("compiles without a diagnostic, a default naming a renamed member included", () => {
		expect(routes.diagnostics).toEqual([]);
		expect(mixed.diagnostics).toEqual([]);
	});

	it("is read from a query and a header as the text it is", () => {
		expect(parsed("searchQuery", { grade: "1" })).toEqual({ grade: "1" });
		expect(parsed("searchQuery", { grade: "10" })).toBe("refused");
		expect(parsed("searchQuery", { stock: "discontinued" })).toEqual({ stock: "discontinued" });
		expect(parsed("searchQuery", { stock: "2" })).toBe("refused");
		expect(parsed("searchQuery", { binding: "hardcover" })).toEqual({ binding: "hardcover" });
		expect(parsed("searchQuery", { binding: "1" })).toBe("refused");
		// Not renamed for JSON: still the integer a query's text spells.
		expect(parsed("searchQuery", { shelf: "7" })).toEqual({ shelf: 7 });
		expect(parsed("searchQuery", { shelf: "upper" })).toBe("refused");
		expect(parsed("searchHeader", { "x-grade": "2" })).toEqual({ "x-grade": "2" });
		expect(parsed("searchHeader", { "x-grade": "20" })).toBe("refused");
		expect(parsed("searchQuery", { first: "1" })).toEqual({ first: "1" });
		expect(parsed("searchQuery", { first: "10" })).toBe("refused");
		// Text, which needs no reading: no attempt at the number the text spells first.
		const source = readFileSync(join(routes.outDir, "schemas.gen.ts"), "utf8");
		expect(source).toMatch(/\tgrade: gradeSchema\.exactOptional\(\),/);
		expect(source).toMatch(/\tfirst: z\.literal\("1"\)\.exactOptional\(\),/);
	});

	it("is the value a form body's discriminated base dispatches its reading on", () => {
		// `jacket` is a boolean read from text for `Hardback`, and text as it is for `Softback`.
		expect(parsed("editionBody", { binding: "hardcover", jacket: "true" })).toEqual({
			binding: "hardcover",
			jacket: true,
		});
		expect(parsed("editionBody", { binding: "paperback", jacket: "true" })).toEqual({
			binding: "paperback",
			jacket: "true",
		});
	});

	it("is a code a form's text spells, read two ways beside a number, and refused", async () => {
		const forms = await compileFixture(here, "forms", { outName: "enumnames-forms" });
		expect(forms.diagnostics).toEqual([
			{ code: "typespec-http-zod/ambiguous-form-reading", severity: "error" },
		]);
	}, 300_000);

	it("is read from a form field as the text it is", () => {
		expect(parsed("filterBody", { stock: "inStock", grade: "1", shelf: "7" })).toEqual({
			stock: "inStock",
			grade: "1",
			shelf: 7,
		});
		expect(parsed("filterBody", { stock: "inStock", grade: "10", shelf: "7" })).toBe("refused");
	});

	it("is the default filled in, and the value an override narrows to", () => {
		expect(parsed("preferencesSchema", {})).toEqual({
			binding: "paperback",
			stock: "discontinued",
		});
		expect(parsed("hardOrderSchema", { binding: "hardcover" })).toEqual({ binding: "hardcover" });
		expect(parsed("hardOrderSchema", { binding: 1 })).toBe("refused");
		expect(parsed("hardOrderSchema", { binding: "paperback" })).toBe("refused");
	});

	it("is each member's value in the shared vocabulary of an enum of two JSON types", () => {
		const vocabularies = readFileSync(join(mixed.outDir, "vocabularies.gen.ts"), "utf8");
		expect(vocabularies).toContain('Edition: ["1", "second"]');
		const edition = mixedSchemas.bookSchema;
		expect(edition?.safeParse({ edition: 1 }).success).toBe(true);
		expect(edition?.safeParse({ edition: "second" }).success).toBe(true);
		expect(edition?.safeParse({ edition: 2 }).success).toBe(false);
	});
});
