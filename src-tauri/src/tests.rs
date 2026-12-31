use super::*;

#[test]
fn lists_workspace_markdown_recursively() {
    let dir = env::temp_dir().join(format!("vekmd-list-{}", std::process::id()));
    fs::create_dir_all(dir.join("notes/deep")).unwrap();
    for skipped in ["node_modules", ".git", "BUILD"] {
        fs::create_dir(dir.join(skipped)).unwrap();
        fs::write(dir.join(skipped).join("hidden.md"), "").unwrap();
    }
    let nested = dir.join("notes").join("deep").join("page.MARKDOWN");
    let top = dir.join("Z.mkd");
    for file in [&nested, &top, &dir.join("notes/image.png")] {
        fs::write(file, "").unwrap();
    }
    let files = list_dir_markdown(dir.to_string_lossy().into_owned()).unwrap();
    fs::remove_dir_all(dir).unwrap();
    assert_eq!(files, [nested, top].map(|p| p.to_string_lossy().into_owned()));
}

#[test]
fn lists_one_level_and_reads_bom_and_relative_arguments() {
    let dir = env::temp_dir().join(format!("vekmd-test-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    for name in [
        "z",
        "A",
        "target",
        "node_modules",
        "BUILD",
        ".git",
        "__pycache__",
        "vendor",
        "dist",
    ] {
        fs::create_dir(dir.join(name)).unwrap();
    }
    for name in [
        "z.md",
        "B.MARKDOWN",
        "a.mkd",
        "c.mdown",
        "img.png",
        ".secret.md",
        "A/nested.md",
        "BUILD/ignored.md",
        "vendor/ignored.md",
    ] {
        fs::write(dir.join(name), "\u{feff}中文").unwrap();
    }
    let items = list_dir_entries(dir.to_str().unwrap().into()).unwrap();
    assert_eq!(
        items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(),
        ["A", "z", "a.mkd", "B.MARKDOWN", "c.mdown", "z.md"]
    );
    assert!(items[0].is_dir && !items[2].is_dir);
    let hits = search_dir_markdown(dir.to_str().unwrap().into(), "中文".into()).unwrap();
    assert_eq!(hits.len(), 5);
    assert!(hits.iter().any(|hit| hit.name == "nested.md"));
    assert!(!hits.iter().any(|hit| hit.name == "ignored.md"));
    let args = ["ignored.md", "A/../B.MARKDOWN", "img.png", "missing.md"];
    let paths = startup_files(args.into_iter().map(str::to_owned), &dir);
    assert_eq!(paths, [normalized(&dir.join("B.MARKDOWN")).unwrap()]);
    assert_eq!(read_markdown_file(paths[0].clone()).unwrap(), "中文");
    fs::remove_dir_all(dir).unwrap();
}
