---
name: NearStake
description: A playful, evidence-first interface for diversified self-custodial NEAR staking.
colors:
  pool-paper: "#f4efe4"
  deep-paper: "#e8e0d1"
  panel-surface: "#fffaf0"
  main-ink: "#141411"
  evidence-gray: "#6c685f"
  hairline: "#14141129"
  match-tomato: "#f04e35"
  mainnet-cobalt: "#2457e6"
  validator-moss: "#55733d"
  shortlist-saffron: "#f1bd32"
  meta-lime: "#c8f547"
  meta-ink: "#10171f"
  white: "#ffffff"
  live-green: "#44a75d"
typography:
  display:
    fontFamily: "Chivo, sans-serif"
    fontSize: "clamp(3.0625rem, 5vw, 5.25rem)"
    fontWeight: 700
    lineHeight: 0.84
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Chivo, sans-serif"
    fontSize: "2.125rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.04em"
  title:
    fontFamily: "Chivo, sans-serif"
    fontSize: "1.5625rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Chivo, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "DM Mono, monospace"
    fontSize: "0.625rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.08em"
  accent:
    fontFamily: "Alegreya, serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1
rounded:
  sharp: "0px"
  micro: "3px"
  stamp: "7px"
  surface: "14px"
  profile-bottom: "12px"
  profile-top: "16px"
  pill: "999px"
spacing:
  micro: "4px"
  xs: "7px"
  sm: "10px"
  md: "14px"
  lg: "22px"
  xl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.match-tomato}"
    textColor: "{colors.main-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sharp}"
    padding: "0 20px"
    height: "50px"
  button-wallet:
    backgroundColor: "{colors.main-ink}"
    textColor: "{colors.pool-paper}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "0 17px"
    height: "42px"
  field-default:
    backgroundColor: "{colors.panel-surface}"
    textColor: "{colors.main-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sharp}"
    padding: "11px 12px"
  chip-evidence:
    backgroundColor: "{colors.shortlist-saffron}"
    textColor: "{colors.main-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 7px"
    height: "22px"
  card-profile:
    backgroundColor: "{colors.panel-surface}"
    textColor: "{colors.main-ink}"
    rounded: "{rounded.profile-top}"
    padding: "19px 22px 14px"
---

# Design System: NearStake

## 1. Overview

**Creative North Star: "The Validator Dating Deck"**

NearStake feels like a physical deck of promising candidates laid beside a compact scorecard. The system uses playful profile language, bold printed color, and tactile controls to invite exploration; live validator evidence, wallet state, and protocol constraints stay close enough to keep every decision grounded.

The interface is expressive without becoming speculative. It favors paper-like surfaces, ink borders, asymmetrical offset shadows, and compact evidence labels over glossy crypto effects. It explicitly rejects casino-like crypto hype and needlessly dense institutional finance UI.

Layouts are task-led: a three-column discovery table on wide screens, focused two-column workspaces for planning and management, and a single-column flow on mobile. Motion communicates swipe direction, progress, loading, and modal state in roughly 180–300 ms, with reduced-motion alternatives required.

**Key Characteristics:**

- Tactile, print-like surfaces with crisp ink structure
- Playful dating language paired with literal staking evidence
- Bright named accents assigned to actions, modes, and validator identity
- Compact mono labels for on-chain facts and operational status
- Responsive layouts that preserve the primary task before secondary context

## 2. Colors

The palette pairs sun-faded paper neutrals with confident tomato, cobalt, moss, saffron, and Meta Pool lime accents.

### Primary

- **Match Tomato** (`#f04e35`): Primary discovery actions, shortlist moments, progress, and romantic emphasis.

### Secondary

- **Mainnet Cobalt** (`#2457e6`): Control-room emphasis and links that need a distinct operational voice.
- **Validator Moss** (`#55733d`): Verification, healthy outcomes, and grounded validator identity.
- **Shortlist Saffron** (`#f1bd32`): Supporting calls to action, selected evidence chips, and optimistic highlights.

### Tertiary

- **Meta Lime** (`#c8f547`) with **Meta Ink** (`#10171f`): Reserved for Meta Pool voting mode so it reads as a related but distinct workflow.
- **Live Green** (`#44a75d`): Live connectivity and positive status only; never decorative filler.

### Neutral

- **Pool Paper** (`#f4efe4`): The app canvas and default light surface.
- **Deep Paper** (`#e8e0d1`): Secondary neutral layer and quiet separation.
- **Panel Surface** (`#fffaf0`): Raised work areas, cards, and form controls.
- **Main Ink** (`#141411`): Primary text, structural borders, and dark inverse surfaces.
- **Evidence Gray** (`#6c685f`): Secondary text that remains readable on paper surfaces.
- **Hairline Ink** (`#14141129`): Dividers and inactive borders; never body text.

### Named Rules

**The Evidence Color Rule.** Accent color must communicate an action, workflow, identity, or state; it is never ambient decoration.

**The Meta Pool Boundary Rule.** Meta Lime and Meta Ink stay inside Meta Pool voting contexts and must not replace NearStake's tomato primary action.

## 3. Typography

**Display Font:** Chivo (with `sans-serif` fallback)  
**Body Font:** Chivo (with `sans-serif` fallback)  
**Accent Font:** Alegreya (with `serif` fallback)  
**Label/Mono Font:** DM Mono (with `monospace` fallback)

**Character:** Chivo gives the product a sturdy, editorial grotesk voice without feeling like a startup template. Alegreya supplies a warmer, literary flirtation, while DM Mono makes live data, statuses, and small controls feel exact.

### Hierarchy

- **Display** (700, `clamp(3.0625rem, 5vw, 5.25rem)`, `0.84`): Discovery and major workflow heroes; balance wrapping and cap tracking at `-0.04em`.
- **Headline** (700, `2.125rem`, `1`): Empty states, card conclusions, and major panel moments.
- **Title** (700, `1.5625rem`, `1.1`): Panel and section headings inside task flows.
- **Body** (400, `0.9375rem`, `1.65`): Explanations and guidance; keep prose near 65–70 characters per line.
- **Label** (500, `0.625rem`, `0.08em`, uppercase): Evidence metadata, statuses, epochs, and compact navigation.
- **Accent** (400 italic where appropriate, `1.25rem`, `1`): Short emotional phrases and numeric moments, never dense operational copy.

### Named Rules

**The Two Voices Rule.** Bricolage speaks for the product, Instrument flirts, and DM Mono verifies; do not let the accent serif or mono face take over whole workflows.

**The Tracking Floor Rule.** New display styles never tighten beyond `-0.04em`, even where older selectors are more aggressive.

## 4. Elevation

NearStake uses a hybrid of flat tonal layering and structural offset shadows. Most containers are defined by a one-pixel ink border; shadows are short, directional, and intentionally physical rather than diffuse ambient glow. Modal and swipe surfaces may use stronger depth because they genuinely leave the page plane.

### Shadow Vocabulary

- **Action Offset** (`3px 3px 0 #141411`): Compact selected actions and shortcuts.
- **Primary Action Lift** (`4px 4px 0 #141411`): Main calls to action; grows to `6px 6px 0 #141411` while translating up-left on hover.
- **Panel Offset** (`5px 6px 0 rgba(20,20,17,.12)`): Operational panels and grouped data.
- **Deck Offset** (`8px 10px 0 rgba(20,20,17,.1)`): The signature draggable validator card only.
- **Modal Depth** (`12px 14px 0 rgba(0,0,0,.5)`): Owner studio and other large overlays.

### Named Rules

**The Physical Shadow Rule.** Use compact offset shadows for tactile state. Bordered containers do not receive decorative wide blur.

## 5. Components

Components feel tactile and confident: standard controls remain recognizable, while ink borders, assertive fills, and short state motion supply personality.

### Buttons

- **Shape:** Primary and secondary task buttons are square (`0px`); wallet and icon buttons may use full pills or circles.
- **Primary:** Match Tomato on Main Ink text, a one-pixel Main Ink border, `50px` minimum height, `0 20px` padding, and a `4px` ink offset shadow.
- **Hover / Focus:** Hover translates up-left by one to two pixels while the offset grows. Every button needs a visible `:focus-visible` outline, and disabled buttons use `opacity: .5` plus a not-allowed cursor.
- **Secondary / Ghost:** Paper-filled secondary actions keep the ink border. Text actions use underlines or clear icon-label pairs rather than a decorative fill.

### Chips

- **Style:** Evidence and state chips use DM Mono, a full-pill shape, tight `3px 7px` padding, and either Saffron or a semantic tint.
- **State:** Selected chips may use confident fill; pending chips return to a transparent background with Hairline Ink border. Status text and icons must carry meaning beyond color.

### Cards / Containers

- **Corner Style:** Operational panels are square; the signature profile deck alone uses `16px 16px 12px 12px` to evoke a held card without becoming over-rounded.
- **Background:** Panel Surface on Pool Paper, or Main Ink for a deliberate inverse rail.
- **Shadow Strategy:** Use Panel Offset for operational groups and Deck Offset only for the draggable validator profile.
- **Border:** One-pixel Main Ink for active structure; Hairline Ink for internal dividers.
- **Internal Padding:** Compact rows use `10–17px`; major work panels use `22–28px`.

### Inputs / Fields

- **Style:** Panel Surface, one-pixel Hairline Ink border, square corners, `11px 12px` padding, and Chivo body text.
- **Focus:** Shift the border to Main Ink and add a `0 0 0 2px #f1bd32` focus ring.
- **Error / Disabled:** Errors use a pale tomato surface with dark red text and `role="alert"`; disabled controls remain legible and visibly inert.
- **Allocation Sliders:** Rebalance unchanged validators proportionally from the weights captured at the beginning of each pointer drag or keyboard adjustment. Do not feed rounded intermediate values back into the same interaction; returning a slider to its starting value must restore the starting distribution.

### Navigation

The `76px` top bar uses a three-part desktop layout: brand, a compact mono proposition, then action navigation. Operational destinations are small bordered buttons; wallet state is a pill. At `760px` and below, secondary destinations collapse while the wallet and primary workflow stay reachable.

### Validator Dating Deck

The signature component combines a 57% media story with a 43% evidence body, a visible next-card layer, swipe stamps, and separate Pass/Shortlist buttons. Dragging, tapping, arrow keys, and full-profile review must remain equivalent ways to decide.

### Distribution Comparison

Allocation review compares the proposed mix with a network-weighted benchmark across the same shortlisted validators. Use HHI concentration and its inverse effective-validator count; state whether the proposal is less or more concentrated, show both distributions, and disclose the calculation. Never describe the proposal as “more diverse” without naming the benchmark. Explain that concentration is U-shaped around the balance point: increasing an underweight share can initially lower concentration. Scores remain tied to the displayed whole-percent allocation, including deterministic rounding remainder changes.

### Creator Pool Suggestion

The allocation list may end with one subdued, clearly disclosed suggestion for the NearStake creator’s validator. Use “Let’s turn the mix up to 11” as the playful headline while labeling the pool as NearStake’s. Keep the row neutral and the plus action colorful but conventional. The pool is never preselected: verify compatibility after the click, preserve a 100% total while rebalancing, and show a literal failure state if verification does not succeed. Ten is the standard cap; the creator pool alone unlocks an eleventh slot.

## 6. Do's and Don'ts

### Do:

- **Do** keep playful dating language close to literal validator evidence and direct wallet consequences.
- **Do** use Match Tomato for the main discovery action and Shortlist Saffron for supporting selection states.
- **Do** use DM Mono for epochs, fees, percentages, status, and compact navigation—not for long prose.
- **Do** preserve one-pixel ink structure and short `3–8px` offset shadows when a surface needs tactile depth.
- **Do** meet WCAG 2.2 AA, provide visible focus, honor reduced motion, and pair every status color with text or an icon.
- **Do** keep new display tracking at or above `-0.04em` and test long validator account IDs at every breakpoint.

### Don't:

- **Don't** resemble casino-like crypto hype: no speculative urgency, neon trading theatrics, or implied returns. (The estimated net APY is the one deliberate exception: it is a derivation from live on-chain fee and performance data against an approximate protocol yield, is always labeled "est.", and must be presented as evidence — never as a promise or a marketing number.)
- **Don't** turn NearStake into a needlessly dense institutional finance dashboard; progressively reveal protocol detail around the action it affects.
- **Don't** use dating-app parody to hide staking risk, transaction uncertainty, fees, reserves, or unbonding time.
- **Don't** use Meta Lime outside Meta Pool voting contexts or let it compete with Match Tomato as the product primary.
- **Don't** apply the signature deck's offset shadow or rounded silhouette to every panel.
- **Don't** rely on Hairline Ink or low-opacity white for essential text without verifying contrast.
