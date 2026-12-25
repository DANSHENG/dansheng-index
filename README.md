# 复旦往年题索引

按课程查找网上公开的复旦往年试卷、回忆题、答案和笔记：<https://dansheng.github.io/dansheng-index/>

这里只有链接、分类和出处，**不存放任何试卷和笔记**，也不转载。文件属于原作者，怎么用以来源的许可为准。课程、年份和类型按文件名自动整理，没有逐份核对。学生自己做的，和学校官方没有关系。

希望移除某个链接，或者发现分类有误，请开一个 [Issue](https://github.com/DANSHENG/dansheng-index/issues)。

## 数据文件

`https://dansheng.github.io/dansheng-index/v1/exams.json`，[旦生 App](https://dansheng.github.io/) 和网页读的是同一份。

```json
{
  "version": 1,
  "generatedAt": "2026-12-24T00:00:00.000Z",
  "sources": [{ "id": "fdu-sharing", "name": "FDU Sharing", "url": "https://github.com/victkk/FDU-Sharing" }],
  "exams": [{
    "id": "44f9e7589d4dfb22fda5",
    "course": "并行分布式计算",
    "title": "2025 期末",
    "year": 2025,
    "exam": "final",
    "kind": "exam",
    "links": [{ "source": "sds-notes", "page": "https://…", "file": "https://…", "format": "pdf", "size": 123456 }]
  }]
}
```

| 字段 | 含义 |
| --- | --- |
| `year`、`academicYear`、`semester` | 取自文件名；`semester` 是 `autumn`、`spring`、`summer`。没写就没有这个字段 |
| `exam` | `midterm` 期中、`final` 期末，看不出来就没有 |
| `kind` | `exam` 试卷、`answer` 答案、`recollection` 回忆题、`mock` 模拟卷、`partial` 片段、`notes` 笔记、复习资料和攻略 |
| `teachers`、`initials` | 文件名或来源页里写明的教师姓名或缩写，不推断 |
| `links` | 同一份文件的各个出处，有直链的在前。`page` 是来源页，`file` 是文件直链；`archive` 是压缩包，`entry` 是包内路径；`scans` 是逐页的扫描图 |

可能增加新字段；含义要变时另开 `v2`，`v1` 保留。

## 更新

GitHub Actions 每周重新读取一次 GitHub 上的来源，抽查一部分链接，提交数据并发布。学校网站、博客、复旦数学资源库和 Notion 题库不在 Actions 里读，需要时在本机更新。

需要 Node.js 24：

```powershell
npm ci
npm test
npm run update                      # 全部来源
npm run update -- --source torsor   # 某个来源
npm run update -- --github          # 只读 GitHub（Actions 用的）
npm run verify -- --limit 60        # 检查一部分链接，不带 --limit 就是全部
npm run build                       # 生成 dist/
```

`npm run discover` 用 GitHub 搜索找新的来源，关键词可以写在本机的 `targets.txt`（每行 `教师缩写 — 课程、课程`，不提交）。设 `GITHUB_TOKEN` 可以提高 GitHub 接口的配额，它只发给 `api.github.com`。

## 增加来源

在 `sources.json` 里加一项，公开仓库只要这几个字段：

```json
{ "id": "example", "label": "课程资料", "kind": "github", "repo": "owner/repo", "url": "https://github.com/owner/repo" }
```

文件夹名看不出课程，或者只有一部分是往年题时，再加这些：

| 字段 | 含义 |
| --- | --- |
| `course` | 整个仓库只有一门课时的课程名 |
| `courses` | `{ "路径的正则": "课程名" }`，用第一个匹配的，比文件夹名优先 |
| `include`、`exclude` | 路径的正则，只读或不读匹配的文件 |
| `notes` | 路径的正则，名字里看不出是笔记的文件夹或文件；文件夹要匹配到 `/` 为止 |

文件名写着笔记、复习、攻略、知识点等的，每个文件一条；笔记文件夹有 4 个以上文件时合成一条，链接到文件夹。作业、实验报告、课件和教材不收。

整个仓库或网站就是一份资料时用 `"kind": "page"`，只要 `label`、`course` 和 `url`；不属于某门课的攻略，`course` 写「攻略与指南」。

ZIP 用 `"kind": "archive"`，`url` 写直链，`pageUrl` 写来源页。网页来源加 `"hashFiles": true` 会下载文件算一次指纹（不保存），和 GitHub 上相同的文件合并成一条。

只收公开、不用登录就能看的来源。来源写着「不得转载」的也可以收，因为这里只放链接；作者不希望被链接的不收。网页来源遵守 robots.txt，要写明 `allowedHosts` 和 `pathPrefixes`。不收录树洞、旦课和其他需要账号的内容。

## 许可

代码按 [GPL-3.0-or-later](LICENSE) 发布。这不改变所链接的试卷和笔记各自的权利状态。
