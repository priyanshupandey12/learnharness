import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import styles from "./welcome.module.css";

export const metadata: Metadata = {
	title: "Learn until it makes sense",
	description: "Start with a question, work through a guided lesson, and build a knowledge graph you can return to.",
};

export default function WelcomePage() {
	return (
		<div className={styles.page}>
			<header className={styles.header}>
				<Link href="/welcome" className={styles.wordmark}>Recall Desk</Link>
				<nav aria-label="Welcome navigation">
					<Link href="/chat/new?mode=practice">Practice</Link>
					<Link href="/" className={styles.openApp}>Open workspace <ArrowRightIcon size={16} aria-hidden /></Link>
				</nav>
			</header>
			<main className={styles.main}>
				<section className={styles.hero} aria-labelledby="welcome-heading">
					<h1 id="welcome-heading">Learn until it<br /><em>makes sense.</em></h1>
					<p>Bring a question. Work through it with an AI tutor that builds on what you already know.</p>
					<Link href="/chat/new" className={styles.primary}>Start a lesson <ArrowRightIcon size={18} aria-hidden /></Link>
				</section>
				<figure className={styles.figure}>
					<Image src="/landing-study-desk.webp" alt="A person seated at a white desk, writing in an open notebook" width={1200} height={800} unoptimized preload />
					<figcaption>
						<a href="https://www.pexels.com/photo/person-sitting-beside-desk-461069/">Photo by Pixabay · Pexels</a>
					</figcaption>
				</figure>
			</main>
		</div>
	);
}
