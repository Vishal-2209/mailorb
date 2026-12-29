"use client";

import FormsLayout from "./ui/layout";
import { FormsHome } from "./ui/home";
import { FormBuilder } from "./ui/builder";
import { PublicFormView } from "./ui/public-form";

export default {
	layout: FormsLayout,
	forms: FormsHome,
	"forms/[id]": FormBuilder,
	"f/[token]": PublicFormView,
};
