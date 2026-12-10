import type { Metadata } from "next";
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
				<section className={styles.how} aria-labelledby="how-heading">
					<h2 id="how-heading" className={styles.sectionTitle}>How it works</h2>
					<ol className={styles.steps}>
						<li><span aria-hidden>01</span><div><h3>Bring a question</h3><p>Pick a topic you’re curious about or a problem you’re stuck on.</p></div></li>
						<li><span aria-hidden>02</span><div><h3>Work through it</h3><p>Your tutor checks what you know and builds the lesson from there.</p></div></li>
						<li><span aria-hidden>03</span><div><h3>Try it yourself</h3><p>Practice with a new problem and explain how you reached your answer.</p></div></li>
					</ol>
				</section>
				<section className={styles.features} aria-labelledby="features-heading">
					<h2 id="features-heading" className={styles.sectionTitle}>Features</h2>
					<div className={styles.board}>
						<article className={`${styles.pin} ${styles.lesson}`}>
							<h3>Guided lessons</h3>
							<p>Go from an opening question to an explanation shaped by your answers.</p>
							<div className={styles.exchange}>
								<p>Why doesn’t a 50% raise undo a 50% cut?</p>
								<p>Start at 100. The cut takes you to 50. The raise adds half of 50, bringing you to 75.</p>
							</div>
							<Link href="/chat/new">Start a lesson <ArrowRightIcon size={16} aria-hidden /></Link>
						</article>
						<article className={`${styles.pin} ${styles.practice}`}>
							<h3>Practice sessions</h3>
							<p>Work through fresh problems and get feedback on your reasoning.</p>
							<Link href="/chat/new?mode=practice">Try practice <ArrowRightIcon size={16} aria-hidden /></Link>
						</article>
						<article className={`${styles.pin} ${styles.graph}`}>
							<h3>Knowledge graph</h3>
							<p>See how the ideas you’ve learned connect and revisit them across lessons.</p>
							<div className={styles.concepts} aria-hidden>
								<span>Percentages</span><ArrowRightIcon size={14} /><span>Growth rates</span><ArrowRightIcon size={14} /><span>Compounding</span>
							</div>
							<Link href="/">Open your graph <ArrowRightIcon size={16} aria-hidden /></Link>
						</article>
					</div>
				</section>
			</main>
		</div>
	);
}
