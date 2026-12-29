import DocsLayout from "./ui/layout";
import { DocsHome } from "./ui/home";
import { DocEditor } from "./ui/editor";
import { PublicDocView } from "./ui/public-doc";

export default {
	layout: DocsLayout,
	docs: DocsHome,
	"docs/[id]": DocEditor,
	"doc/[token]": PublicDocView,
};
