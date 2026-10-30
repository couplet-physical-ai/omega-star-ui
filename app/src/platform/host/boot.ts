// main.tsx imports this first: the plugin host exists before the shell (and so any plugin) renders.
import { installHost } from ".";

installHost();
