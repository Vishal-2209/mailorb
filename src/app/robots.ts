import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
	return {
		rules: [
			{
				userAgent: "*",
				allow: ["/"],
				disallow: [
					"/api/",
					"/jmap/",
					"/inbox",
					"/sent",
					"/drafts",
					"/archived",
					"/spam",
					"/trash",
					"/starred",
					"/snoozed",
					"/scheduled",
					"/promotions",
					"/folders",
					"/labels",
					"/admin",
					"/calendar",
					"/booking",
					"/drive",
					"/contacts",
					"/calls",
					"/launch",
					"/settings",
				],
			},
		],
		sitemap: "https://mail.va7.dev/sitemap.xml",
		host: "https://mail.va7.dev",
	};
}
