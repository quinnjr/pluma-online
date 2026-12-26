import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
	parseCategories,
	parseHome,
	parsePipelines,
	parsePlugins,
	type RawPerson,
	type RawPipeline,
	type RawPlugin,
	type RawPublication
} from './scrape';

const db = new PrismaClient();

// Authoritative source for catalogue + project metadata. The HTML structure
// has been stable since 2022:
//   /plugins.html   indexes one HTML page per plugin category (3-col table)
//   /pipelines.html groups pipelines into status sections (2-col tables)
//   /              (home) carries the People and Citations sections
// Override with PLUMA_BASE_URL to point at a staging mirror.
const PLUMA_BASE = (process.env.PLUMA_BASE_URL ?? 'https://biorg.cs.fiu.edu/pluma').replace(
	/\/$/,
	''
);

async function seedCategoriesAndLanguages(plugins: RawPlugin[]) {
	const catNames = [...new Set(plugins.map((p) => p.category))];
	const langNames = [...new Set(plugins.map((p) => p.language))];

	for (const name of catNames) {
		await db.category.upsert({ where: { name }, create: { name }, update: {} });
	}
	for (const name of langNames) {
		await db.language.upsert({ where: { name }, create: { name }, update: {} });
	}

	const cats = Object.fromEntries((await db.category.findMany()).map((c) => [c.name, c.id]));
	const langs = Object.fromEntries((await db.language.findMany()).map((l) => [l.name, l.id]));
	return { cats, langs };
}

async function fetchText(url: string): Promise<string> {
	const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
	if (!r.ok) throw new Error(`GET ${url} -> ${r.status} ${r.statusText}`);
	return r.text();
}

async function scrapePlugins(): Promise<RawPlugin[]> {
	console.log(`Scraping plugin catalogue from ${PLUMA_BASE}/plugins.html…`);
	const indexHtml = await fetchText(`${PLUMA_BASE}/plugins.html`);
	const categories = parseCategories(indexHtml);

	if (categories.length === 0) {
		throw new Error(
			`No category links found at ${PLUMA_BASE}/plugins.html — site structure may have changed.`
		);
	}
	console.log(`  ↳ ${categories.length} categories discovered`);

	const pages = await Promise.all(
		categories.map(async (cat) => ({ cat, html: await fetchText(`${PLUMA_BASE}/${cat.slug}`) }))
	);

	const plugins: RawPlugin[] = [];
	let skipped = 0;
	for (const { cat, html } of pages) {
		const page = parsePlugins(html, cat.name);
		plugins.push(...page.plugins);
		skipped += page.skipped;
	}

	if (skipped > 0) console.log(`  ↳ skipped ${skipped} malformed rows`);
	console.log(`  ↳ ${plugins.length} plugins scraped`);
	return plugins;
}

async function seedPlugins() {
	const plugins = await scrapePlugins();
	const { cats, langs } = await seedCategoriesAndLanguages(plugins);

	console.log(`Upserting ${plugins.length} plugins into Postgres…`);
	for (const p of plugins) {
		await db.plugin.upsert({
			where: { name_categoryId: { name: p.name, categoryId: cats[p.category] } },
			create: {
				name: p.name,
				description: p.description,
				githubUrl: p.githubUrl,
				categoryId: cats[p.category],
				languageId: langs[p.language],
				verified: true
			},
			update: {
				description: p.description,
				githubUrl: p.githubUrl,
				languageId: langs[p.language]
			}
		});
	}
	console.log(`  ↳ ${Object.keys(cats).length} categories, ${Object.keys(langs).length} languages`);
}

async function scrapePipelines(): Promise<RawPipeline[]> {
	console.log(`Scraping pipeline pool from ${PLUMA_BASE}/pipelines.html…`);
	const html = await fetchText(`${PLUMA_BASE}/pipelines.html`);
	const pipelines = parsePipelines(html);

	if (pipelines.length === 0) {
		throw new Error(
			`No pipeline rows parsed from ${PLUMA_BASE}/pipelines.html — site structure may have changed.`
		);
	}
	console.log(`  ↳ ${pipelines.length} pipelines scraped`);
	return pipelines;
}

async function seedPipelines() {
	const pipelines = await scrapePipelines();
	console.log(`Upserting ${pipelines.length} pipelines into Postgres…`);
	for (const p of pipelines) {
		await db.pipeline.upsert({
			where: { name: p.name },
			create: p,
			update: p
		});
	}
}

async function scrapeHomeSections(): Promise<{ people: RawPerson[]; pubs: RawPublication[] }> {
	console.log(`Scraping home page from ${PLUMA_BASE}/ for people + citations…`);
	const html = await fetchText(`${PLUMA_BASE}/`);
	const { people, pubs } = parseHome(html);

	if (people.length === 0) throw new Error(`No people parsed from ${PLUMA_BASE}/.`);
	if (pubs.length === 0) throw new Error(`No citations parsed from ${PLUMA_BASE}/.`);
	console.log(`  ↳ ${people.length} people, ${pubs.length} citations`);
	return { people, pubs };
}

async function seedPeopleAndPublications() {
	const { people, pubs } = await scrapeHomeSections();

	console.log(`Upserting ${people.length} people…`);
	for (const person of people) {
		const links = person.homepage ? [{ label: 'Homepage', href: person.homepage }] : [];
		const data = {
			role: person.role,
			kind: person.kind,
			linksJson: JSON.stringify(links),
			sortOrder: person.sortOrder
		};
		await db.person.upsert({
			where: { name: person.name },
			create: { name: person.name, ...data },
			update: data
		});
	}

	console.log(`Upserting ${pubs.length} publications…`);
	for (const p of pubs) {
		await db.publication.upsert({
			where: { title: p.title },
			create: p,
			update: p
		});
	}
}

async function main() {
	await seedPlugins();
	await seedPipelines();
	await seedPeopleAndPublications();

	const [plugins, categories, languages, pipelines, people, pubs, users] = await Promise.all([
		db.plugin.count(),
		db.category.count(),
		db.language.count(),
		db.pipeline.count(),
		db.person.count(),
		db.publication.count(),
		db.user.count()
	]);

	console.log('\n──── Seed Summary ────');
	console.log(`  Plugins:      ${plugins}`);
	console.log(`  Categories:   ${categories}`);
	console.log(`  Languages:    ${languages}`);
	console.log(`  Pipelines:    ${pipelines}`);
	console.log(`  People:       ${people}`);
	console.log(`  Publications: ${pubs}`);
	console.log(`  Users:        ${users}`);
}

main()
	.catch((e) => {
		console.error(e);
		process.exit(1);
	})
	.finally(() => db.$disconnect());
