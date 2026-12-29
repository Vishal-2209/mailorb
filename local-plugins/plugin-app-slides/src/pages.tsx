import SlidesLayout from "./ui/layout";
import { SlidesHome } from "./ui/home";
import { DeckEditor } from "./ui/deck-editor";
import { PublicDeckView } from "./ui/public-deck";

export default {
	layout: SlidesLayout,
	slides: SlidesHome,
	"slides/[id]": DeckEditor,
	"s/[token]": PublicDeckView,
};
