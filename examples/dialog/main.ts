import { provide, scope, signal } from "stage1";
import { type Member, Members, SignedIn } from "./members.ts";

// What a server would send: the team, and who is signed in
const team = signal<readonly Member[]>([
  { id: "maya", name: "Maya Chen", role: "Owner" },
  { id: "tom", name: "Tom Reyes", role: "Admin" },
  { id: "priya", name: "Priya Natarajan", role: "Member" },
  { id: "jonas", name: "Jonas Berg", role: "Member" },
]);

// The app's root: what it provides reaches every dialog its pages open
scope(() => {
  provide(SignedIn, "maya");
  Members(document.querySelector("main")!, team);
});
