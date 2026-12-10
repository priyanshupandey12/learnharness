import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";
import styles from "./welcome.module.css";

export const metadata: Metadata = {
	title: "LearnHarness | Learn until it makes sense",
	description: "Start with a question, work through a guided lesson, and build a knowledge graph you can return to.",
};

const features = [
	{ title: "Learn from where you are", description: "Your tutor starts with what you already know and explains the next idea step by step." },
	{ title: "Put it into practice", description: "Try a problem, explain your reasoning, and work through the parts you find difficult." },
	{ title: "Connect what you learn", description: "Revisit ideas and see how they fit together in your knowledge graph." },
];

export default function WelcomePage() {
	return (
		<div className={styles.page}>
			<header className={styles.header}>
				<Link href="/welcome" className={styles.wordmark}>LearnHarness</Link>
				<nav aria-label="Welcome navigation">
					<a href="#how-it-works" className={styles.navLink}>How it works</a>
					<Link href="/" className={styles.openApp}>Open workspace <ArrowRightIcon size={16} aria-hidden /></Link>
				</nav>
			</header>
			<main className={styles.main}>
				<section className={styles.hero} aria-labelledby="welcome-heading">
					<h1 id="welcome-heading">Learn until it<br /><em>makes sense.</em></h1>
					<p>Bring a question. Work through it with an AI tutor that builds on what you already know.</p>
					<Link href="/chat/new" className={styles.primary}>Start a lesson <ArrowRightIcon size={18} aria-hidden /></Link>
				</section>
				<section className={styles.spread} aria-label="Example lesson">
					<figure className={styles.figure}>
						<Image src="/landing-moon.webp" alt="A crescent Moon above the blue and orange layers of Earth's atmosphere" width={1023} height={682} unoptimized preload />
						<figcaption>
							<a href="https://science.nasa.gov/resource/crescent-moon-from-the-international-space-station/">Crescent Moon from the ISS · NASA</a>
						</figcaption>
					</figure>
					<div className={styles.example}>
						<h2>Why does the Moon change shape?</h2>
						<p>Imagine a lamp shining on a ball. Half the ball is lit. Now walk around it. How much of that bright half can you see?</p>
						<details>
							<summary>See the explanation <ArrowDownIcon size={15} aria-hidden /></summary>
							<p>Sunlight illuminates half the Moon. As the Moon orbits Earth, we see different amounts of that lit half. Those changing views are the phases.</p>
						</details>
					</div>
				</section>
				<section id="how-it-works" className={styles.workflow}>
					<h2>How it works</h2>
					<ul>
						{features.map(({ title, description }) => (
							<li key={title}><h3>{title}</h3><p>{description}</p></li>
						))}
					</ul>
					<div className={styles.links}>
						<Link href="/chat/new?mode=practice">Start a practice session <ArrowRightIcon size={16} aria-hidden /></Link>
						<Link href="/">Open your knowledge graph <ArrowRightIcon size={16} aria-hidden /></Link>
					</div>
				</section>
			</main>
		</div>
	);
}
