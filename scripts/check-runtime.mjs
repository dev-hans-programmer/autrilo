const [major] = process.versions.node.split(".").map(Number);

if (!major || major < 22) {
  console.error(
    `Autrilo Automation requires Node.js 22 or newer; current runtime is ${process.version}. Run "nvm use" before installing.`,
  );
  process.exit(1);
}
