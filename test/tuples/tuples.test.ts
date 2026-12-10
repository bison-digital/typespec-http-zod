import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getSourceLocation } from "@typespec/compiler";
import { getOpenAPI3 } from "@typespec/openapi3";
import Ajv2020 from "ajv/dist/2020.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import {
	compileScenario,
	type CompiledScenario,
	depthSources,
	discoverScenarios,
} from "../conformance/corpus.js";
import { compileFixture, type CompiledFixture } from "../support/compile-fixture.js";
import { componentsAt30 } from "../support/oas30.js";
import { typecheckEmitted } from "../support/typecheck-emitted.js";

/**
 * **A tuple validates as openapi3 publishes it.** See `tuples.tsp`.
 *
 * 0.31.0's first answer refused every tuple, which was safe while only an operation's types were
 * declared. Every component the document publishes is declared now, and an OAuth2 flow model - a
 * `scopes` tuple, published as a component though no operation reaches it - stopped a service using
 * `OAuth2Auth` compiling. From openapi3 1.18 a tuple of `n` positions is `minItems: n`, `maxItems: n`
 * at every version: beside `prefixItems` at 3.1, so exactly `n` values each checked at its position,
 * and beside `items: {}` at 3.0, which has no `prefixItems`, so any `n` values. Published as 3.0 and
 * 3.1 together, the two documents disagree about `["a", 1]` for `[int32, string]`, and a tuple a
 * request, a response or a parameter holds is refused. One only a type no operation reaches holds -
 * the flow model's - is checked against nothing on the wire, and is declared by its positions, which
 * accept what both documents accept. A parameter or a header is text on the wire, read as no
 * positions, and stays refused.
 */

const here = fileURLToPath(new URL(".", import.meta.url));

interface Mode {
	readonly compiled: CompiledFixture;
	readonly schemas: Record<string, ZodType>;
	readonly byDocument: (component: string, value: unknown) => boolean;
}

/** Each position checked: 3.1, sealed and open, and 3.2 sealed. */
async function load(sealed: boolean, version: "3.1.0" | "3.2.0" = "3.1.0"): Promise<Mode> {
	const outName =
		version === "3.2.0" ? "tuples-32-sealed" : sealed ? "tuples-sealed" : "tuples-open";
	const compiled = await compileFixture(here, "tuples", {
		outName,
		extraOptions: { "seal-object-schemas": sealed },
		openapiVersions: [version],
	});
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
	) as { openapi: string; components: Record<string, unknown> };
	expect(document.openapi).toBe(version);
	const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
	const byDocument = (component: string, value: unknown): boolean =>
		ajv.validate(
			{ $ref: `#/components/schemas/${component}`, components: document.components },
			value,
		);
	return { compiled, schemas, byDocument };
}

let modes: Mode[];
/** openapi3's default, 3.0 alone, sealed and open. */
let at30: Mode[];
/** 3.0 and 3.1 together. */
let both: CompiledFixture;

async function load30(sealed: boolean): Promise<Mode> {
	const compiled = sealed
		? await compileFixture(here, "tuples", {
				outName: "tuples-30-sealed",
				extraOptions: { "seal-object-schemas": true },
				openapiVersions: null,
			})
		: await compileFixture(here, "tuples", {
				outName: "tuples-30-open",
				extraOptions: { "seal-object-schemas": false, "compile-schemas": true },
				openapiVersions: null,
			});
	const schemas = (await import(join(compiled.outDir, "schemas.gen.ts"))) as Record<
		string,
		ZodType
	>;
	const [record] = await getOpenAPI3(compiled.program, {
		"openapi-versions": ["3.0.0"],
		"seal-object-schemas": sealed,
	});
	const document = JSON.parse(
		JSON.stringify(record !== undefined && !record.versioned ? record.document : {}),
	) as { components: Record<string, unknown> };
	const components = componentsAt30(document, "response");
	const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
	const byDocument = (component: string, value: unknown): boolean =>
		ajv.validate({ $ref: `#/components/schemas/${component}`, components }, value);
	return { compiled, schemas, byDocument };
}

beforeAll(async () => {
	modes = [await load(true), await load(false), await load(true, "3.2.0")];
	at30 = [await load30(true), await load30(false)];
	both = await compileFixture(here, "tuples", {
		outName: "tuples-both",
		openapiVersions: ["3.0.0", "3.1.0"],
	});
}, 300_000);

const shapes = (overrides: Record<string, unknown>): Record<string, unknown> => ({
	pair: [1, "a"],
	empty: [],
	nullable: [null, { x: 1, y: 2 }],
	literal: ["a", 1, true],
	points: [
		[
			{ x: 1, y: 2 },
			{ x: 3, y: 4 },
		],
	],
	...overrides,
});

describe("a tuple", () => {
	it("is refused only as a parameter and a header, each once", () => {
		for (const { compiled } of modes) {
			const refused = compiled.program.diagnostics.filter((d) => d.severity === "error");
			expect(refused.map((d) => d.code)).toEqual([
				"typespec-http-zod/unsupported-type",
				"typespec-http-zod/unsupported-type",
			]);
			for (const each of refused) {
				expect(each.message).toContain("a parameter typed as a tuple");
				expect(each.message).toContain("Declare the parameter as a list of one element type");
			}
		}
	});

	it("validates exactly its positions, each checked, as the 3.1 and 3.2 documents do", () => {
		const values: Record<string, unknown>[] = [
			shapes({}),
			shapes({ pair: [] }),
			shapes({ pair: [1] }),
			shapes({ pair: [1, "a", "extra", 3] }),
			shapes({ pair: ["a", 1] }),
			shapes({ pair: [1.5, "a"] }),
			shapes({ pair: "1,a" }),
			shapes({ empty: [1, "x", null] }),
			shapes({ nullable: ["s", { x: 1, y: 2 }] }),
			shapes({ nullable: [null, { x: 1 }] }),
			shapes({ nullable: [1] }),
			shapes({ literal: ["b"] }),
			shapes({ literal: ["a", 2] }),
			shapes({ literal: ["a", 1, false, "rest"] }),
			shapes({ points: [[{ x: 1, y: 2 }], []] }),
			shapes({ points: [[{ x: 1, y: "2" }]] }),
			shapes({ maybe: [] }),
			shapes({ maybe: [true, "rest"] }),
			shapes({ maybe: ["true"] }),
			shapes({ maybe: null }),
		];
		for (const { schemas, byDocument } of modes) {
			for (const value of values) {
				const result = schemas.shapesSchema?.safeParse(value);
				expect(result?.success, JSON.stringify(value)).toBe(byDocument("Shapes", value));
				if (result?.success === true) expect(result.data).toEqual(value);
			}
			for (const value of [{ range: [1, 2] }, { range: [] }, { range: [1, "2"] }, {}]) {
				expect(schemas.windowSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
					byDocument("Window", value),
				);
			}
			for (const value of [{ code: [1, "a"] }, { code: ["a", 1] }, { code: [1] }]) {
				expect(schemas.problemSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
					byDocument("Problem", value),
				);
			}
			for (const value of [
				{ type: "implicit", scopes: ["read", "write"] },
				{ type: "implicit", scopes: [] },
				{ type: "implicit", scopes: ["read", "write", "admin"] },
				{ type: "implicit", scopes: ["write"] },
				{ type: "implicit" },
			]) {
				expect(schemas.flowSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
					byDocument("Flow", value),
				);
			}
		}
	});

	it("validates any values, exactly as many as its positions, as the 3.0 document does", () => {
		const cases: readonly (readonly [Record<string, unknown>, boolean])[] = [
			[shapes({}), true],
			// Positions unchecked: the 3.0 document states the length alone.
			[shapes({ pair: ["a", 1] }), true],
			[shapes({ literal: [false, "b", 2] }), true],
			[shapes({ nullable: [1, 2] }), true],
			[shapes({ maybe: ["true"] }), true],
			// Every other length refused, an empty tuple's included.
			[shapes({ pair: [] }), false],
			[shapes({ pair: [1] }), false],
			[shapes({ pair: [1, "a", "extra"] }), false],
			[shapes({ empty: [1] }), false],
			[shapes({ maybe: [] }), false],
			[shapes({ points: [[{ x: 1, y: 2 }]] }), false],
			[shapes({ pair: "1,a" }), false],
		];
		for (const { compiled, schemas, byDocument } of at30) {
			// A `null` in a position is no `unpublishable-null`: the 3.0 document states no position.
			expect(
				compiled.program.diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
			).toEqual(["typespec-http-zod/unsupported-type", "typespec-http-zod/unsupported-type"]);
			for (const [value, accepted] of cases) {
				expect(schemas.shapesSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
					accepted,
				);
				expect(byDocument("Shapes", value), `${JSON.stringify(value)}, the document`).toBe(
					accepted,
				);
			}
			for (const value of [
				{ type: "implicit", scopes: ["read", "write"] },
				{ type: "implicit", scopes: [1, 2] },
				{ type: "implicit", scopes: ["read"] },
				{ type: "implicit", scopes: ["read", "write", "admin"] },
			]) {
				expect(schemas.flowSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
					byDocument("Flow", value),
				);
			}
		}
	});

	it("is refused where 3.0 and 3.1 are published together and a request or response holds it, each once", () => {
		const refused = both.program.diagnostics.filter(
			(d) => d.code === "typespec-http-zod/ambiguous-tuple",
		);
		// `pair`, `nullable`, `literal`, `points`' element, `maybe`, `Problem.code` and `Window.range`.
		// The empty tuple is `[]` in both documents, the parameter and header are refused as before, and
		// `Flow.scopes` is held by a model no operation reaches.
		expect(refused.map((d) => d.severity)).toEqual(Array(7).fill("error"));
		expect(refused[0]?.message).toContain(
			"publishes OpenAPI 3.0, which states its length and no position, so any 2 values are accepted, and OpenAPI 3.1.0, which checks each position",
		);
		expect(
			both.program.diagnostics.filter((d) => d.code === "typespec-http-zod/unsupported-type"),
		).toHaveLength(2);
		// Refused in the validator and the contract type alike, and the module still loads.
		const schemas = readFileSync(join(both.outDir, "schemas.gen.ts"), "utf8");
		expect(schemas).toMatch(/\bpair: z\.never\(\),/);
		expect(schemas).toMatch(/\bcode: z\.never\(\),/);
		expect(schemas).toMatch(/\brange: z\.never\(\)\.exactOptional\(\),/);
		expect(readFileSync(join(both.outDir, "requests.gen.ts"), "utf8")).toMatch(/\bpair: never;/);
		const { output, failed } = typecheckEmitted(both.outDir);
		expect(output).toBe("");
		expect(failed).toBe(false);
	});

	/**
	 * **Held only by a type no operation reaches, a tuple is checked against nothing on the wire**,
	 * and is not refused: refused, an OAuth2 flow model's `scopes` stopped every service using
	 * `OAuth2Auth` and publishing 3.0 with a later version compiling. Its declaration reads the
	 * positions, which accept exactly what the 3.1 document accepts - and so nothing the 3.0 one,
	 * which states the length alone, refuses.
	 */
	it("is declared by its positions where 3.0 and 3.1 are published together and no operation reaches it", async () => {
		const schemas = (await import(join(both.outDir, "schemas.gen.ts"))) as Record<string, ZodType>;
		const documents = await Promise.all(
			(["3.0.0", "3.1.0"] as const).map(async (version) => {
				const [record] = await getOpenAPI3(both.program, {
					"openapi-versions": [version],
					"seal-object-schemas": true,
				});
				const document = JSON.parse(
					JSON.stringify(record !== undefined && !record.versioned ? record.document : {}),
				) as { components: Record<string, unknown> };
				return version === "3.0.0"
					? { components: componentsAt30(document, "response") }
					: document;
			}),
		);
		const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
		const [at30, at31] = documents.map(
			(document) =>
				(value: unknown): boolean =>
					ajv.validate(
						{ $ref: "#/components/schemas/Flow", components: document?.components },
						value,
					),
		);
		let readApart = 0;
		for (const value of [
			{ type: "implicit", scopes: ["read", "write"] },
			{ type: "implicit", scopes: ["write", "read"] },
			{ type: "implicit", scopes: [1, 2] },
			{ type: "implicit", scopes: [] },
			{ type: "implicit", scopes: ["read"] },
			{ type: "implicit", scopes: ["read", "write", "admin"] },
			{ type: "implicit" },
		]) {
			const accepted = schemas.flowSchema?.safeParse(value).success;
			expect(accepted, JSON.stringify(value)).toBe(at31?.(value));
			if (accepted === true) expect(at30?.(value), JSON.stringify(value)).toBe(true);
			if (at30?.(value) !== at31?.(value)) readApart += 1;
		}
		// Not vacuous: the two documents do read some of these apart.
		expect(readApart).toBe(2);
		const contracts = readFileSync(join(both.outDir, "requests.gen.ts"), "utf8");
		expect(contracts).toMatch(/scopes: \["read", "write"\];/);
	});

	it("states a refused parameter and header as nothing, in its validator and its contract type alike", () => {
		for (const { compiled, schemas } of modes) {
			for (const q of ["1,a", ["1", "a"], [1, "a"]]) {
				expect(schemas.queryQuery?.safeParse({ q }).success, JSON.stringify(q)).toBe(false);
			}
			expect(schemas.queryQuery?.safeParse({}).success).toBe(true);
			expect(schemas.headerResponse200Headers?.safeParse({ "x-pair": "1,a" }).success).toBe(false);
			const contracts = readFileSync(join(compiled.outDir, "requests.gen.ts"), "utf8");
			expect(contracts).toContain('readonly headers: { readonly "x-pair": never }');
		}
	});

	it("states the tuple in its contract type as the validator reads it", () => {
		for (const { compiled } of modes) {
			const contracts = readFileSync(join(compiled.outDir, "requests.gen.ts"), "utf8");
			expect(contracts).toMatch(/pair: \[number, string\];/);
			expect(contracts).toMatch(/empty: unknown\[\];/);
		}
		for (const { compiled } of at30) {
			const contracts = readFileSync(join(compiled.outDir, "requests.gen.ts"), "utf8");
			expect(contracts).toMatch(/pair: unknown\[\];/);
			expect(contracts).toMatch(/points: unknown\[\]\[\];/);
		}
	});

	it("typechecks with its contract type, the wire contract included", () => {
		for (const { compiled } of [...modes, ...at30]) {
			const { output, failed } = typecheckEmitted(compiled.outDir);
			expect(output).toBe("");
			expect(failed).toBe(false);
		}
	});
});

describe("a model a tuple holds", () => {
	/**
	 * **Reached through the tuple only where the document reaches it.** At 3.0 the positions are
	 * `items: {}`, so `Author` is published from no reference, as declared, and validated as such;
	 * read as 3.1 reads it, through the tuple sent in a create body, it was refused as
	 * `split-visibility`, as 3.1 publishes it.
	 */
	it("is published as declared at 3.0, which reaches nothing through a tuple", async () => {
		const at30 = await compileFixture(here, "held", { outName: "held-30", openapiVersions: null });
		expect(at30.diagnostics).toEqual([]);
		const schemas = (await import(join(at30.outDir, "schemas.gen.ts"))) as Record<string, ZodType>;
		const [record] = await getOpenAPI3(at30.program, {
			"openapi-versions": ["3.0.0"],
			"seal-object-schemas": true,
		});
		const document = JSON.parse(
			JSON.stringify(record !== undefined && !record.versioned ? record.document : {}),
		) as { components: Record<string, unknown> };
		const components = componentsAt30(document, "response");
		const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
		for (const value of [{ id: "1", name: "n" }, { name: "n" }, { id: "1" }]) {
			expect(schemas.authorSchema?.safeParse(value).success, JSON.stringify(value)).toBe(
				ajv.validate({ $ref: "#/components/schemas/Author", components }, value),
			);
		}
		const at31 = await compileFixture(here, "held", { outName: "held-31" });
		expect(at31.diagnostics.map((d) => d.code)).toEqual(["typespec-http-zod/split-visibility"]);
	}, 300_000);
});

describe("an OAuth2 flow model of `@typespec/http-specs`", () => {
	/**
	 * **The corpus at 3.0 and 3.1 together, and no scenario refused as `ambiguous-tuple`.** Its tuples
	 * are its OAuth2 flows' `scopes`, each held by a model no operation reaches; refused, the three
	 * scenarios declaring `MyFlow` did not compile. Each is graded here against both documents.
	 */
	it("compiles at 3.0 and 3.1 together, its flow declared by its positions", async () => {
		const outRoot = join(here, ".out-corpus-both");
		const flows = ["authentication/oauth2", "authentication/union", "authentication/noauth/union"];
		const refused: string[] = [];
		const compiled = new Map<string, CompiledScenario>();
		for (const scenario of [...discoverScenarios(), ...depthSources()]) {
			const each = await compileScenario(scenario, outRoot, ["3.0.0", "3.1.0"]);
			if (each.failure?.code === "typespec-http-zod/ambiguous-tuple") refused.push(scenario.name);
			if (flows.includes(scenario.name)) compiled.set(scenario.name, each);
		}
		expect(refused).toEqual([]);
		expect([...compiled.keys()].toSorted()).toEqual(flows.toSorted());
		const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
		const scope = "https://security.microsoft.com/.default";
		for (const [name, each] of compiled) {
			expect(each.failure, name).toBeUndefined();
			const schemas = (await import(join(each.zodDir, "schemas.gen.ts"))) as Record<
				string,
				ZodType
			>;
			const graders = ["3.0.0", "3.1.0"].map((version) => {
				const document = JSON.parse(
					readFileSync(join(each.openapiDir, version, "openapi.json"), "utf8"),
				) as { components: Record<string, unknown> };
				const components =
					version === "3.0.0" ? componentsAt30(document, "response") : document.components;
				return (value: unknown): boolean =>
					ajv.validate({ $ref: "#/components/schemas/MyFlow", components }, value);
			});
			const [at30, at31] = graders;
			const flow = (scopes: unknown): unknown => ({
				type: "implicit",
				authorizationUrl: "https://login.microsoftonline.com/common/oauth2/authorize",
				scopes,
			});
			let readApart = 0;
			for (const value of [flow([scope]), flow(["other"]), flow([]), flow([scope, scope])]) {
				const accepted = schemas.myFlowSchema?.safeParse(value).success;
				expect(accepted, `${name}: ${JSON.stringify(value)}`).toBe(at31?.(value));
				if (accepted === true)
					expect(at30?.(value), `${name}: ${JSON.stringify(value)}`).toBe(true);
				if (at30?.(value) !== at31?.(value)) readApart += 1;
			}
			expect(readApart, name).toBe(1);
		}
	});
});

describe("a `null` in a tuple's position", () => {
	/**
	 * **Refused as `unpublishable-null` only where the 3.0 document publishes it.** See
	 * `positions.tsp`. `Point | null` is a reference beside `null`, which the 3.0 document refuses
	 * wherever it writes it: in `Shape.point` it does. In a tuple's position it writes nothing, since
	 * a 3.0 tuple is `items: {}` beside its length, so the tuple was refused for a `null` no document
	 * states. Where 3.0 and 3.1 are published together a tuple an operation reaches is refused as
	 * `ambiguous-tuple`, and one no operation reaches is read by its positions, `null` and all.
	 */
	const positions = join(here, "positions.tsp");
	const lines = readFileSync(positions, "utf8").split("\n");
	/** This emitter's diagnostics, each as `code: the source line it points at`. */
	const reported = (compiled: CompiledFixture): string[] =>
		compiled.program.diagnostics
			.filter((d) => d.code.startsWith("typespec-http-zod/"))
			.map((d) => {
				const at =
					typeof d.target === "object" && d.target !== null
						? getSourceLocation(d.target as Parameters<typeof getSourceLocation>[0])
						: undefined;
				const line =
					at === undefined ? "?" : lines[at.file.getLineAndCharacterOfPosition(at.pos).line];
				return `${d.code.slice("typespec-http-zod/".length)}: ${line?.trim()}`;
			})
			.toSorted();
	const graderAt = async (
		compiled: CompiledFixture,
		version: "3.0.0" | "3.1.0",
	): Promise<(component: string, value: unknown) => boolean> => {
		const [record] = await getOpenAPI3(compiled.program, {
			"openapi-versions": [version],
			"seal-object-schemas": true,
		});
		const document = JSON.parse(
			JSON.stringify(record !== undefined && !record.versioned ? record.document : {}),
		) as { components: Record<string, unknown> };
		const components =
			version === "3.0.0" ? componentsAt30(document, "request") : document.components;
		const ajv = new Ajv2020.default({ strict: false, validateFormats: false });
		return (component, value) =>
			ajv.validate({ $ref: `#/components/schemas/${component}`, components }, value);
	};
	const shapes: readonly unknown[] = [
		{ origin: [null], layout: [{ point: null }] },
		{ origin: [{ x: 1 }], layout: [{ point: { x: 1 } }] },
		{ origin: ["a"], layout: [1] },
		{ origin: [], layout: [{ point: null }] },
		{ origin: [null, null], layout: [{ point: null }] },
	];
	const layouts: readonly unknown[] = [
		{ origin: [null, "a"] },
		{ origin: [{ x: 1 }, "a"] },
		{ origin: [1, 2] },
		{ origin: [null] },
	];
	const schemasOf = async (compiled: CompiledFixture): Promise<Record<string, ZodType>> =>
		(await import(join(compiled.outDir, "schemas.gen.ts"))) as Record<string, ZodType>;

	it("is refused at 3.0 alone only where the document publishes it, in a property", async () => {
		const compiled = await compileFixture(here, "positions", {
			outName: "positions-30",
			openapiVersions: null,
		});
		expect(reported(compiled)).toEqual([
			"unpublishable-null: origin?: Point | null;",
			"unpublishable-null: point?: Point | null;",
		]);
		const schemas = await schemasOf(compiled);
		const byDocument = await graderAt(compiled, "3.0.0");
		for (const [component, values] of [
			["Shape", shapes],
			["Layout", layouts],
		] as const) {
			for (const value of values) {
				expect(
					schemas[`${component.toLowerCase()}Schema`]?.safeParse(value).success,
					`${component} ${JSON.stringify(value)}`,
				).toBe(byDocument(component, value));
			}
		}
		// Published, and refused: the 3.0 document's `Shape.point` refuses `null`.
		expect(byDocument("Shape", { origin: [null], layout: [{}], point: null })).toBe(false);
	});

	it("is checked as the 3.1 document checks it", async () => {
		const compiled = await compileFixture(here, "positions", { outName: "positions-31" });
		expect(reported(compiled)).toEqual([]);
		const schemas = await schemasOf(compiled);
		const byDocument = await graderAt(compiled, "3.1.0");
		for (const [component, values] of [
			["Shape", [...shapes, { origin: [null], layout: [{ point: null }], point: null }]],
			["Layout", layouts],
		] as const) {
			for (const value of values) {
				expect(
					schemas[`${component.toLowerCase()}Schema`]?.safeParse(value).success,
					`${component} ${JSON.stringify(value)}`,
				).toBe(byDocument(component, value));
			}
		}
	});

	it("is no refusal of its own at 3.0 and 3.1 together, a reached tuple refused as `ambiguous-tuple`", async () => {
		const compiled = await compileFixture(here, "positions", {
			outName: "positions-both",
			openapiVersions: ["3.0.0", "3.1.0"],
		});
		expect(reported(compiled)).toEqual([
			"ambiguous-tuple: layout: [{ point: Point | null }];",
			"ambiguous-tuple: origin: [Point | null];",
			"unpublishable-null: origin?: Point | null;",
			"unpublishable-null: point?: Point | null;",
		]);
		// A component a position names is refused in its validator too: every document publishes it.
		expect(readFileSync(join(compiled.outDir, "schemas.gen.ts"), "utf8")).toMatch(
			/export const markSchema = z\.strictObject\(\{\s*origin: z\.never\(\)\.exactOptional\(\),/,
		);
		const schemas = await schemasOf(compiled);
		const [at30, at31] = [await graderAt(compiled, "3.0.0"), await graderAt(compiled, "3.1.0")];
		let readApart = 0;
		for (const value of layouts) {
			const accepted = schemas.layoutSchema?.safeParse(value).success;
			expect(accepted, JSON.stringify(value)).toBe(at31("Layout", value));
			if (accepted === true) expect(at30("Layout", value), JSON.stringify(value)).toBe(true);
			if (at30("Layout", value) !== at31("Layout", value)) readApart += 1;
		}
		// `[1, 2]`: any two values at 3.0, a `Point` or `null` then a string at 3.1.
		expect(readApart).toBe(1);
		expect(schemas.layoutSchema?.safeParse({ origin: [null, "a"] }).success).toBe(true);
	});
});
