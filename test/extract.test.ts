import assert from "node:assert/strict";
import { it } from "node:test";
import {
	extractAnalysis,
	extractionBody,
	extractionQuery,
	extractResult,
	type Field,
	readSummary,
	validateFields,
} from "../extract.ts";

const hours: Field = { name: "hours", type: "string", description: "Opening hours" };
const fields: Field[] = [
	hours,
	{ name: "price", type: "number", description: "Price in USD" },
	{ name: "open", type: "boolean", description: "Open now?" },
];
const empty = { hours: null, price: null, open: null };

it("leaves normal calls unchanged and only customizes the summary for opted-in calls", () => {
	assert.deepEqual(extractionBody([]), {});
	assert.equal(extractionQuery, "");
	assert.equal(extractResult({ summary: "ordinary" }, []), "{}");
	const body = extractionBody(fields);
	assert.deepEqual(Object.keys(body), ["summary_prompt"]);
	assert.match(String(body.summary_prompt), /\["price","number","Price in USD"\]/);
	assert.match(String(body.summary_prompt), /null/);
});

it("rejects bad schemas and oversized prompts before dispatch", () => {
	for (const bad of [
		null,
		[null],
		[hours, hours],
		...["constructor", "__proto__", "prototype", "toString", "a.b", "1st", "a".repeat(41)].map((name) => [
			{ ...hours, name },
		]),
		[{ ...hours, type: "object" }],
		...[" ", "x\ny", "a".repeat(121)].map((description) => [{ ...hours, description }]),
		Array.from({ length: 9 }, (_, i) => ({ ...hours, name: `f${i}` })),
		Array.from({ length: 8 }, (_, i) => ({ ...hours, name: `f${i}`, description: '"'.repeat(120) })),
	]) {
		assert.throws(() => validateFields(bad as Field[]));
		assert.throws(() => extractionBody(bad as Field[]));
	}
});

it("retains typed false and zero but not arbitrary keys or malformed values", () => {
	const read = (summary: string) => JSON.parse(extractResult({ summary }, fields));
	assert.deepEqual(read('{"open":false,"hours":"9-5","price":0,"other":"secret","__proto__":{}}'), {
		hours: "9-5",
		price: 0,
		open: false,
	});
	assert.deepEqual(read('{"open":"false","price":"0","hours":[]}'), empty);
	assert.deepEqual(read('{"hours":{},"price":1e999,"open":1}'), empty);
	assert.deepEqual(read('{"hours":"  ","price":2.5}'), { ...empty, price: 2.5 });
	assert.deepEqual(read(JSON.stringify({ hours: "x".repeat(301), open: true })), { ...empty, open: true });
});

it("does not guess from prose, raw transcripts or unrelated analysis", () => {
	for (const summary of [
		undefined,
		null,
		{},
		"null",
		"[]",
		'Not JSON {"open":true}',
		`${" ".repeat(8192)}{"open":true}`,
	]) {
		assert.deepEqual(
			JSON.parse(extractResult({ summary, analysis: { open: true }, concatenated_transcript: "Open" }, fields)),
			empty,
		);
	}
});

it("only allows redacted descriptions when reading receipts", () => {
	const receipt = [{ ...hours, description: "" }];
	assert.throws(() => validateFields(receipt));
	assert.throws(() => extractionBody(receipt));
	assert.equal(extractResult({ summary: '{"hours":"9-5"}' }, receipt), '{"hours":"9-5"}');
	assert.throws(() => extractResult({}, [{ ...hours, name: "__proto__", description: "" }]));
});

it("distinguishes pending, malformed and explicit all-null answers, filters contact data", () => {
	const read = (summary: unknown) => extractAnalysis({ summary }, fields);
	assert.equal(read(null).analysisState, "pending");
	for (const bad of ["prose", "{}", '{"hours":"9"}', JSON.stringify({ ...empty, open: 1 })])
		assert.equal(read(bad).analysisState, "invalid");
	assert.equal(read(JSON.stringify(empty)).analysisState, "ready");
	assert.deepEqual(
		JSON.parse(read(JSON.stringify({ ...empty, hours: "test@example.com", price: 2025550101 })).answers),
		empty,
	);
});

it("validates structured summary evidence strictly", () => {
	const ok = { summary: "Open today", outcome: "reported_success", consent: true, confirmed: true };
	for (const change of [
		{ confirmed: false },
		{ confirmed: "true" },
		{ consent: false },
		{ summary: " " },
		{ outcome: "success" },
		{ unknown: 1 },
	]) {
		const result = readSummary(JSON.stringify({ ...ok, ...change }));
		assert.equal(result.analysisState, "invalid");
		assert.equal(result.outcome, "unknown");
	}
	assert.equal(readSummary(JSON.stringify({ ...ok, summary: "Call +12025550101" })).summary, "[redacted]");
});

it("withholds answers without explicit consent in new receipts and retains legacy parsing", () => {
	const answers = { hours: "9-5", price: 12, open: true };
	for (const consent of [false, null, undefined, "yes"]) {
		const summary = JSON.stringify({ answers, consent });
		assert.deepEqual(JSON.parse(extractAnalysis({ summary }, fields, true).answers), empty);
	}
	assert.deepEqual(
		JSON.parse(extractAnalysis({ summary: JSON.stringify({ answers, consent: true }) }, fields, true).answers),
		answers,
	);
	assert.equal(readSummary("Open today", true).analysisState, "invalid");
	assert.equal(readSummary("Open today").summary, "Open today");
	for (const consent of [false, true])
		assert.equal(
			readSummary(JSON.stringify({ consent, outcome: "declined", confirmed: false, summary: "An answer" }), true)
				.summary,
			"",
		);
});
