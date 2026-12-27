import { describe, expect, it } from 'vitest';
import { PersonKind, PipelineStatus } from '@prisma/client';
import {
	parseCategories,
	parseHome,
	parsePipelines,
	parsePlugins
} from '../../prisma/scrape';

describe('parseCategories', () => {
	it('keeps each counted category page once and drops every other link', () => {
		const html = `
			<a href="plugins.html"><b>Plugins (300)</b></a>
			<a href="Assembly.html"><b>Assembly (21)</b></a>
			<a href="Assembly.html">Assembly (21)</a>
			<a href="other/Page.html">Elsewhere (3)</a>
			<a href="about.html">About</a>
			<a href="Machine.htm">Machine (2)</a>
			<a name="top">Top (1)</a>
			<a href="GWAS.html">\n  GWAS  (4) </a>`;
		expect(parseCategories(html)).toEqual([
			{ slug: 'Assembly.html', name: 'Assembly' },
			{ slug: 'GWAS.html', name: 'GWAS' }
		]);
	});
});

describe('parsePlugins', () => {
	it('reads the three-column rows and counts incomplete ones', () => {
		const html = `<table>
			<tr><td><b>Name</b></td><td>Description</td><td>Language</td></tr>
			<tr><td><a href=" https://github.com/x/Bowtie ">Bowtie</a></td>
				<td>Aligns &amp; maps\n   <i>reads</i></td><td> C++ </td></tr>
			<tr><td><a href="https://github.com/x/Bare">Bare</a><td><td>R
			<tr><td><a href="https://github.com/x/Two">Two</a></td><td>two cells</td></tr>
		</table>`;
		expect(parsePlugins(html, 'Assembly')).toEqual({
			plugins: [
				{
					name: 'Bowtie',
					description: 'Aligns & maps reads',
					githubUrl: 'https://github.com/x/Bowtie',
					language: 'C++',
					category: 'Assembly'
				}
			],
			skipped: 1
		});
	});
});

describe('parsePipelines', () => {
	const row = (name: string) =>
		`<tr><td><a href="https://github.com/x/${name}">${name}</a></td><td>${name} text</td></tr>`;

	it('gives each row the status of the heading before its table', () => {
		const html = `<div>
			<u><b>Completed, Released (1)</b></u><br><p>note</p><table>${row('A')}</table>
			<u><b>In Progress (2)</b></u><table>${row('A')}${row('B')}</table>
			<u>Unrelated (1)</u><table>${row('C')}</table>
			<u><b>Future (1)</b></u>
		</div><table>${row('D')}</table>`;
		expect(parsePipelines(html).map((p) => [p.name, p.status, p.description])).toEqual([
			['A', PipelineStatus.Completed, 'A text'],
			['B', PipelineStatus.InProgress, 'B text']
		]);
	});
});

describe('parseHome', () => {
	const html = `
		<div id="bigcolumn"><h3>People</h3>
			<p><b>Lead Developer:</b> <a href="https://example.org/ada">Dr. Ada L</a></p>
			<p>No role here</p>
			<p><b>Student:</b> <a href="mailto:bob@example.org">Bob</a></p>
		</div>
		<div id="bigcolumn"><h3> Citations </h3>
			<p><b>A. One and B. Two.</b> (2018) <b>A title.</b> <i>Bioinformatics</i> 34(17):2881-2888</p>
			<p><b>C. Three</b> (2020) <b>Another title,</b> <i>Venue</i></p>
			<p><b>No year</b> <b>Dropped</b> <i>Venue</i></p>
		</div>
		<div id="other"><h3>People</h3><p><b>X:</b> <a href="/x">X</a></p></div>`;

	it('reads people in page order', () => {
		expect(parseHome(html).people).toEqual([
			{
				name: 'Ada L',
				role: 'Lead Developer',
				homepage: 'https://example.org/ada',
				kind: PersonKind.Contributor,
				sortOrder: 10
			},
			{
				name: 'Bob',
				role: 'Student',
				homepage: null,
				kind: PersonKind.Student,
				sortOrder: 20
			}
		]);
	});

	it('reads citations, with volume, issue and pages when present', () => {
		expect(parseHome(html).pubs).toEqual([
			{
				authors: 'A. One and B. Two',
				year: 2018,
				title: 'A title',
				venue: 'Bioinformatics',
				volume: 34,
				issue: 17,
				pages: '2881–2888'
			},
			{ authors: 'C. Three', year: 2020, title: 'Another title', venue: 'Venue' }
		]);
	});
});
