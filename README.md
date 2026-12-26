# 复旦往年题索引

按课程查找网上公开的复旦往年试卷、回忆题、答案、笔记、作业、实验和课件：<https://dansheng.github.io/dansheng-index/>

这里只有链接、分类和出处，**不存放任何文件**，也不转载。文件属于原作者，怎么用以来源的许可为准。课程、年份和类型按文件名自动整理，没有逐份核对。学生自己做的，和学校官方没有关系。

**[投稿](https://dansheng.github.io/dansheng-index/submit.html)**：在网页上写考题回忆，交试卷、笔记或链接，见 [CONTRIBUTING.md](CONTRIBUTING.md)。投稿的文件由投稿人上传到本仓库的 Issue，索引里仍然只有链接。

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
| `kind` | `exam` 试卷、`answer` 答案、`recollection` 回忆题、`mock` 模拟卷、`partial` 片段、`notes` 笔记、复习资料和攻略、`homework` 作业和习题、`lab` 实验和课程项目、`slides` 课件。以后还可能增加 |
| `teachers`、`initials` | 文件名或来源页里写明的教师姓名或缩写，不推断 |
| `links` | 同一份文件的各个出处，有直链的在前。`page` 是来源页，`file` 是文件直链；`archive` 是压缩包，`entry` 是包内路径；`scans` 是逐页的扫描图；`login` 是打开它需要登录的网站，没有就不用登录 |

可能增加新字段；含义要变时另开 `v2`，`v1` 保留。

`v1/hashes.json` 是 `{ "文件的 git blob 指纹": "条目 id" }`，投稿页用它查重复。

## 更新

GitHub Actions 每周重新读取一次 GitHub 上的来源，抽查一部分链接，提交数据并发布。学校网站、博客、复旦数学资源库和 Notion 题库不在 Actions 里读，需要时在本机更新。

需要 Node.js 24：

```powershell
npm ci
npm test
npm run update                      # 全部来源
npm run update -- --source torsor   # 某个来源
npm run update -- --github          # 只读 GitHub 和仓库里的清单（Actions 用的）
npm run update -- --lists           # 只读仓库里的清单 lists/，不联网
npm run verify -- --limit 60        # 检查一部分链接，不带 --limit 就是全部
npm run build                       # 生成 dist/
```

`npm run discover` 用 GitHub 搜索找新的来源，关键词可以写在本机的 `targets.txt`（每行 `教师缩写 — 课程、课程`，不提交）。设 `GITHUB_TOKEN` 可以提高 GitHub 接口的配额，它只发给 `api.github.com`。

## 增加来源

在 `sources.json` 里加一项，公开仓库只要这几个字段：

```json
{ "id": "example", "label": "课程资料", "kind": "github", "repo": "owner/repo", "url": "https://github.com/owner/repo" }
```

文件夹名看不出课程，或者文件名看不出是什么时，再加这些：

| 字段 | 含义 |
| --- | --- |
| `course` | 整个仓库只有一门课时的课程名 |
| `courses` | `{ "路径的正则": "课程名" }`，用第一个匹配的，比文件夹名优先 |
| `include`、`exclude` | 路径的正则，只读或不读匹配的文件 |
| `notes`、`homework`、`lab`、`slides` | 路径的正则，名字里看不出是笔记、作业、实验或课件的文件夹或文件；文件夹要匹配到 `/` 为止 |
| `exam` | 路径的正则，名字里看不出是试卷的文件。先打开确认过再写 |

文件名写明是什么的，每个文件一条。一个文件夹里有 4 个以上笔记，或者 3 个以上作业、实验、课件时合成一条，链接到文件夹；同一门课的 `lab1`、`lab2`、`lab3` 也合成一条。文件名里带学号的不单独列出。

老师自己写的讲义、习题答案和实验教材都收。正式出版的教材扫描件不收：上传的人没有出版社的许可，链接过去也可能要担责任。

整个仓库或网站就是一份资料时用 `"kind": "page"`，只要 `label`、`course` 和 `url`；`type` 写 `homework`、`lab` 或 `slides`，不写就是笔记。不属于某门课的攻略，`course` 写「攻略与指南」；一个仓库里有许多门课的写「多门课程合集」。

ZIP 用 `"kind": "archive"`，`url` 写直链，`pageUrl` 写来源页。网页来源加 `"hashFiles": true` 会下载文件算一次指纹（不保存），和 GitHub 上相同的文件合并成一条。

只收公开、不用登录就能看的来源，日月光华 BBS 除外（见下）。来源写着「不得转载」的也可以收，因为这里只放链接；作者不希望被链接的不收。网页来源遵守 robots.txt，要写明 `allowedHosts` 和 `pathPrefixes`。别人从树洞转到公开网页上的内容可以收；树洞、旦课本身要登录，读不到，也不去绕过。

日月光华课务版的帖子要登录才能看正文，所以条目标明「需登录日月光华」。它的 robots.txt 不允许程序抓取，因此用 `"kind": "list"`：条目手工整理在 `lists/` 的一个 JSON 文件里（格式见 [CONTRIBUTING.md](CONTRIBUTING.md)），来源里写 `items`（文件路径）和 `login`（网站名）。更新和检查链接时都不访问 BBS。清单只写课程、老师和链接，不抄题目，不写发帖人。

旦生社区里审核通过的投稿用 `"kind": "square"`，`url` 写社区网页，`api` 写公开列表的地址（`https://…/v1/public/submissions`）。每次都读完整的列表，撤下的投稿随之消失；中途出错就保留上一次的结果。只取课程、类型、时间、教师和链接，不取正文和作者。社区还没有公网地址，所以 `sources.json` 里还没有这一项。

## 许可

代码按 [GPL-3.0-or-later](LICENSE) 发布。这不改变所链接的文件各自的权利状态。
