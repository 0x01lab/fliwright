import fs from 'node:fs';
import path from 'node:path';

/** Validate native source/toolchain inputs without requiring Xcode on the checker host. */
export function validateNativeStack(root, stack) {
  const errors = [];
  for (const [relativeRoot, contract] of Object.entries(stack.nativeProjects ?? {})) {
    const projectRoot = path.join(root, relativeRoot);
    if (!fs.existsSync(projectRoot)) { errors.push(`${relativeRoot}: native project is missing.`); continue; }
    const files = validateSources(root, relativeRoot, contract, errors);
    const projectPath = path.join(projectRoot, contract.project);
    if (!fs.existsSync(projectPath)) { errors.push(`${relativeRoot}: native Xcode project is missing.`); continue; }
    const project = fs.readFileSync(projectPath, 'utf8');
    for (const [key, value] of Object.entries(contract.requiredBuildSettings)) {
      const entries = [...project.matchAll(new RegExp(`\\b${key}\\s*=\\s*([^;]+);`, 'g'))];
      if (!entries.length || entries.some(entry => entry[1].trim().replace(/^"|"$/g, '') !== value)) {
        errors.push(`${relativeRoot}: ${key} must equal ${value}.`);
      }
    }
    if (/PBXFileReference[^\n]*\.(?:a|framework|xcframework)\b/.test(project)) {
      errors.push(`${relativeRoot}: external dependencies require an explicit native stack contract.`);
    }
    validateSwiftPackages(relativeRoot, projectPath, project, contract.swiftPackages ?? [], errors);
    for (const file of files) {
      if (/(?:^|\/)(?:Podfile|Cartfile|Package\.swift)$|\.podspec$|\.xcconfig$/.test(file)) {
        errors.push(`${relativeRoot}/${file}: unapproved native dependency/build manifest.`);
      }
    }
    for (const scheme of contract.schemes) if (!files.includes(scheme)) errors.push(`${relativeRoot}/${scheme}: shared Xcode scheme is missing.`);
  }
  for (const [relativeRoot, contract] of Object.entries(stack.nativeSourceFixtures ?? {})) {
    const fixtureRoot = path.join(root, relativeRoot);
    if (!fs.existsSync(fixtureRoot)) { errors.push(`${relativeRoot}: native source fixture is missing.`); continue; }
    const files = validateSources(root, relativeRoot, contract, errors);
    for (const file of files) {
      if (/(?:^|\/)(?:Podfile|Cartfile|Package\.swift|(?:build|settings)\.gradle(?:\.kts)?|gradle\.properties|gradlew(?:\.bat)?|libs\.versions\.toml)$|\.podspec$|\.xcconfig$|\.(?:xcodeproj|xcworkspace)(?:\/|$)/.test(file)) {
        errors.push(`${relativeRoot}/${file}: generated Xcode/Gradle projects and dependency/build manifests do not belong in source fixtures.`);
      }
    }
    for (const entry of fs.readdirSync(fixtureRoot)) {
      if (/\.(?:xcodeproj|xcworkspace)$/.test(entry)) errors.push(`${relativeRoot}/${entry}: generated Xcode project in a source fixture.`);
    }
  }
  return errors;
}

function validateSwiftPackages(relativeRoot, projectPath, project, approved, errors) {
  const manifest = project.replace(/\/\*[\s\S]*?\*\//g, '');
  const hasPackages = /XC(?:Remote|Local)SwiftPackageReference|XCSwiftPackageProductDependency|packageReferences\s*=/.test(manifest);
  if (!approved.length && !hasPackages) return;
  if (!approved.length) {
    errors.push(`${relativeRoot}: external dependencies require an explicit native stack contract.`);
    return;
  }

  const references = [...manifest.matchAll(/\b(\w+)\s*=\s*\{\s*isa\s*=\s*XCRemoteSwiftPackageReference;\s*repositoryURL\s*=\s*"([^"]+)";\s*requirement\s*=\s*\{\s*kind\s*=\s*exactVersion;\s*version\s*=\s*"?([\w.-]+)"?;\s*\};\s*\};/g)];
  const products = [...manifest.matchAll(/isa\s*=\s*XCSwiftPackageProductDependency;\s*package\s*=\s*(\w+)\s*;\s*productName\s*=\s*"?([\w-]+)"?;/g)];
  const packageList = manifest.match(/packageReferences\s*=\s*\(([^)]*)\);/);
  const compare = entries => JSON.stringify(entries.map(entry => JSON.stringify(entry)).sort());
  const declared = references.map(([, id, url, version]) => ({ url, version,
    products: products.filter(([, packageId]) => packageId === id).map(([, , name]) => name).sort() }));
  if (/XCLocalSwiftPackageReference/.test(manifest)
    || references.length !== [...manifest.matchAll(/isa\s*=\s*XCRemoteSwiftPackageReference\b/g)].length
    || products.length !== [...manifest.matchAll(/isa\s*=\s*XCSwiftPackageProductDependency\b/g)].length
    || products.some(([, id]) => !references.some(([, referenceId]) => id === referenceId))
    || compare(references.map(([, id]) => id)) !== compare((packageList?.[1] ?? '').split(',').map(id => id.trim()).filter(Boolean))
    || compare(declared) !== compare(approved.map(({ url, version, products }) => ({ url, version, products: [...products].sort() })))) {
    errors.push(`${relativeRoot}: Swift packages must match the explicit native stack contract.`);
    return;
  }

  try {
    const lock = path.join(path.dirname(projectPath), 'project.xcworkspace/xcshareddata/swiftpm/Package.resolved');
    const { pins } = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (!approved.every(({ url, version }) => pins.some(pin => pin.location === url
      && pin.state?.version === version && pin.state?.revision))) {
      errors.push(`${relativeRoot}: Package.resolved must pin the approved Swift packages.`);
    }
  } catch {
    errors.push(`${relativeRoot}: missing or invalid Swift Package.resolved.`);
  }
}

function validateSources(root, relativeRoot, contract, errors) {
  const projectRoot = path.join(root, relativeRoot);
  const files = walk(projectRoot, errors).map(file => path.relative(projectRoot, file).split(path.sep).join('/'));
  const sources = files.filter(file => /\.(swift|m|mm|h|c|cpp|java|kt)$/.test(file)).sort();
  if (JSON.stringify(sources) !== JSON.stringify([...contract.sources].sort())) errors.push(`${relativeRoot}: native source roster differs from framework.json.`);
  for (const source of sources.filter(file => file.endsWith('.swift'))) {
    const contents = fs.readFileSync(path.join(projectRoot, source), 'utf8');
    for (const match of contents.matchAll(/^\s*(?:@[\w() ]+\s+)?(?:public |internal )?import\s+(?:(?:class|struct|enum|protocol|func|var|typealias)\s+)?([\w]+)/gm)) {
      if (!contract.allowedImports.includes(match[1])) errors.push(`${relativeRoot}/${source}: unapproved Swift framework ${match[1]}.`);
    }
  }
  for (const source of sources.filter(file => /\.(java|kt)$/.test(file))) {
    const contents = fs.readFileSync(path.join(projectRoot, source), 'utf8');
    for (const match of contents.matchAll(/(?:^|[;\n])\s*import\s+(?:static\s+)?([\w.*]+)/g)) {
      if (!contract.allowedImports.includes(match[1])) errors.push(`${relativeRoot}/${source}: unapproved Android import ${match[1]}.`);
    }
  }
  return files;
}

function walk(directory, errors) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) { errors.push(`${file}: native source symlinks are not governed.`); return []; }
    if (entry.name === 'xcuserdata' || entry.name === '.DS_Store') return [];
    return entry.isDirectory() ? walk(file, errors) : [file];
  });
}
