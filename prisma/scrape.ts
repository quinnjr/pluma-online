// Turns the pages of the canonical PluMA site into rows. Nothing here touches
// the network or the database, so the parsing can be tested on its own.
import { PipelineStatus, PersonKind } from '@prisma/client';
import { attr, findAll, nextSibling, parseHtml, textOf } from './html';

export type RawPlugin = {
	name: string;
	description: string;
	githubUrl: string;
	language: string;
	category: string;
};

export type RawPipeline = {
	name: string;
	description: string;
	githubUrl: string;
	status: PipelineStatus;
};

export type RawPerson = {
	name: string;
	role: string;
	homepage: string | null;
	kind: PersonKind;
	sortOrder: number;
};

export type RawPublication = {
	authors: string;
	year: number;
	title: string;
	venue: string;
	volume?: number;
	issue?: number;
	pages?: string;
};

/** Links to the category pages, from plugins.html. */
export function parseCategories(html: string): { slug: string; name: string }[] {
	// Category links look like <a href="Assembly.html"><b>Assembly (21)</b></a>.
	// Filter out self-links and anything pointing off this directory.
	const seen = new Set<string>();
	const categories: { slug: string; name: string }[] = [];
	for (const link of findAll(parseHtml(html), 'a')) {
		const href = attr(link, 'href');
		if (!href?.endsWith('.html') || href === 'plugins.html' || href.includes('/')) continue;
		const m = textOf(link)
			.trim()
			.match(/^(.+?)\s*\(\d+\)\s*$/);
		if (!m || seen.has(href)) continue;
		seen.add(href);
		categories.push({ slug: href, name: m[1].trim() });
	}
	return categories;
}

/** The plugin rows of one category page. */
export function parsePlugins(
	html: string,
	category: string
): { plugins: RawPlugin[]; skipped: number } {
	const plugins: RawPlugin[] = [];
	let skipped = 0;
	for (const tr of findAll(parseHtml(html), 'tr')) {
		const tds = findAll(tr, 'td');
		if (tds.length !== 3) continue;
		const link = findAll(tds[0], 'a')[0];
		const name = textOf(link).trim();
		const githubUrl = (attr(link, 'href') ?? '').trim();
		const description = textOf(tds[1]).replace(/\s+/g, ' ').trim();
		const language = textOf(tds[2]).trim();
		// Header rows have no <a> in the first cell — name and githubUrl come
		// out empty, so we drop them silently. Anything else with a partial
		// row gets counted as a skip so the operator can investigate.
		if (!name || !githubUrl) continue;
		if (!language || !description) {
			skipped++;
			continue;
		}
		plugins.push({ name, description, githubUrl, language, category });
	}
	return { plugins, skipped };
}

// Maps the section labels on pipelines.html onto the PipelineStatus enum.
// "Completed, Released" and "Completed, Not Released" both collapse to
// `Completed` — the schema has no separate "released" axis.
function pipelineStatusFromLabel(label: string): PipelineStatus | null {
	const norm = label.toLowerCase();
	if (norm.startsWith('completed')) return PipelineStatus.Completed;
	if (norm.startsWith('in progress')) return PipelineStatus.InProgress;
	if (norm.startsWith('future')) return PipelineStatus.Future;
	return null;
}

/** The pipeline rows of pipelines.html. */
export function parsePipelines(html: string): RawPipeline[] {
	// Each section is `<u><b>Status (N)</b></u> ... <table>...</table>`. The <u>
	// and the <table> are siblings under the same content column, so we take the
	// first table that follows each <u>.
	const pipelines: RawPipeline[] = [];
	const seen = new Set<string>();
	for (const u of findAll(parseHtml(html), 'u')) {
		const m = textOf(u)
			.trim()
			.match(/^(.+?)\s*\(\d+\)$/);
		if (!m) continue;
		const status = pipelineStatusFromLabel(m[1]);
		if (!status) continue;

		const table = nextSibling(u, 'table');
		if (!table) continue;

		for (const tr of findAll(table, 'tr')) {
			const tds = findAll(tr, 'td');
			if (tds.length !== 2) continue;
			const link = findAll(tds[0], 'a')[0];
			const name = textOf(link).trim();
			const githubUrl = (attr(link, 'href') ?? '').trim();
			const description = textOf(tds[1]).replace(/\s+/g, ' ').trim();
			if (!name || !githubUrl || !description) continue;
			// Pipeline.name is unique site-wide; first occurrence wins so the
			// "Released" status takes priority over re-listings in other groups.
			if (seen.has(name)) continue;
			seen.add(name);
			pipelines.push({ name, description, githubUrl, status });
		}
	}
	return pipelines;
}

// Drop common honorifics so the upsert key matches across re-runs even if
// the live page later gains/loses a "Prof./Dr./Mr." prefix.
function stripHonorific(s: string): string {
	return s.replace(/^(?:Prof|Dr|Mr|Mrs|Ms|Sr|Jr)\.?\s+/, '').trim();
}

function personKindFromRole(role: string): PersonKind {
	const norm = role.toLowerCase();
	if (norm.includes('developer') || norm.includes('engineer') || norm.includes('contributor')) {
		return PersonKind.Contributor;
	}
	if (norm.includes('student')) return PersonKind.Student;
	if (norm.includes('alum')) return PersonKind.Alumni;
	return PersonKind.Faculty;
}

/** The People and Citations sections of the home page. */
export function parseHome(html: string): { people: RawPerson[]; pubs: RawPublication[] } {
	const people: RawPerson[] = [];
	const pubs: RawPublication[] = [];

	for (const col of findAll(parseHtml(html), 'div')) {
		if (attr(col, 'id') !== 'bigcolumn') continue;
		const heading = textOf(findAll(col, 'h3')[0]).trim();

		if (heading === 'People') {
			let order = 10;
			for (const p of findAll(col, 'p')) {
				const role = textOf(findAll(p, 'b')[0]).replace(/:\s*$/, '').trim();
				const link = findAll(p, 'a')[0];
				const rawName = textOf(link).trim();
				if (!role || !rawName) continue;
				const homepage = (attr(link, 'href') ?? '').trim();
				people.push({
					name: stripHonorific(rawName),
					role,
					homepage: homepage.startsWith('mailto:') ? null : homepage || null,
					kind: personKindFromRole(role),
					sortOrder: order
				});
				order += 10;
			}
		} else if (heading === 'Citations') {
			for (const p of findAll(col, 'p')) {
				const bolds = findAll(p, 'b');
				if (bolds.length < 2) continue;
				const authors = textOf(bolds[0]).replace(/\.$/, '').trim();
				const title = textOf(bolds[1]).replace(/[.,]\s*$/, '').trim();
				const venue = textOf(findAll(p, 'i')[0]).trim();
				if (!authors || !title || !venue) continue;

				const text = textOf(p);
				const yearMatch = text.match(/\((\d{4})\)/);
				if (!yearMatch) continue;
				const year = Number(yearMatch[1]);

				// "34(17):2881-2888" → volume / issue / pages
				const vipMatch = text.match(/(\d+)\((\d+)\):(\d+(?:[\-–]\d+)?)/);
				const out: RawPublication = { authors, year, title, venue };
				if (vipMatch) {
					out.volume = Number(vipMatch[1]);
					out.issue = Number(vipMatch[2]);
					out.pages = vipMatch[3].replace('-', '–');
				}
				pubs.push(out);
			}
		}
	}
	return { people, pubs };
}
