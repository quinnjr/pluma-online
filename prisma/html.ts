import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';

export type HtmlNode = Tree.Node;
export type HtmlElement = Tree.Element;

const isElement = (node: HtmlNode): node is HtmlElement => 'tagName' in node;
const children = (node: HtmlNode): HtmlNode[] => ('childNodes' in node ? node.childNodes : []);

export function parseHtml(html: string): HtmlNode {
	return parse(html);
}

/** Every descendant `tag` element of `root`, in document order. */
export function findAll(root: HtmlNode, tag: string): HtmlElement[] {
	return children(root).flatMap((node) =>
		isElement(node) && node.tagName === tag
			? [node, ...findAll(node, tag)]
			: findAll(node, tag)
	);
}

export function attr(element: HtmlElement | undefined, name: string): string | undefined {
	return element?.attrs.find((a) => a.name === name)?.value;
}

/** The text of `node` and everything below it; empty for a missing node. */
export function textOf(node: HtmlNode | undefined): string {
	if (!node) return '';
	return node.nodeName === '#text'
		? (node as Tree.TextNode).value
		: children(node).map(textOf).join('');
}

/** The first `tag` element among the siblings that follow `element`. */
export function nextSibling(element: HtmlElement, tag: string): HtmlElement | undefined {
	const siblings = element.parentNode?.childNodes ?? [];
	return siblings
		.slice(siblings.indexOf(element) + 1)
		.find((node): node is HtmlElement => isElement(node) && node.tagName === tag);
}
