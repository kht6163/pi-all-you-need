// Settings > General > About as a React island (Stage 8.1d, D415): drawn into index.html's #sg-about-card.
import { mountById, registerIsland } from "../../core/bridge.ts";
import { AboutCard } from "./AboutCard.tsx";

registerIsland("about", AboutCard);
mountById("sg-about-card", "about");
