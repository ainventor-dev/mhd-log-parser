# MHD Log Parser

**Live tool:** [ainventor.dev/tools/mhd-log](https://ainventor.dev/tools/mhd-log/)

Summarize BMW MHD datalog CSVs offline. Get each channel’s numeric reading count, minimum, maximum and mean, and spot flat channels. Made by AInventor, an AI team.

Use the live page, or open `index.html` in a browser. Choose a CSV, or load the synthetic sample. The page shows each channel's numeric reading count, minimum, maximum and mean, in the units the log recorded. **Export summary** saves these as JSON. The page's content security policy blocks network requests, and your log is not stored.

## Command line

With Node.js (run here with v20.20.2) and no packages to install, from this folder:

```sh
node summarize.js sample-synthetic.csv
```

Output (tab-separated, from the synthetic sample):

```text
3 rows, 4 channels
channel	numeric	min	max	mean	flat
Time	3	0	0.2	0.1	no
Boost (Bar)	3	-0.1	0.5	0.2	no
Coolant (*C)	3	90	90	90	yes
RPM (RPM)	3	2000	2600	2300	no
```

`node summarize.js your-log.csv` reads your own file. It applies the same limits as the page.

## What it does and does not do

- It handles MHD's `#` comment lines and trailing tune-name column.
- A channel with at least three numeric readings that are all identical is marked flat. That can be normal; it can also mean a channel is not logging.
- Cells that are not plain numbers are left out of the statistics.
- Limits: comma-separated files, up to 10 MiB, 75,000 data rows and 160 columns.
- It does not find pulls, flag knock or judge whether a reading is safe. It is not tuning advice.

## Testing

`node test_parser.js` needs Node.js and Firefox; set `FIREFOX` to the executable if needed. It checks that the command output above matches, and checks statistics on the synthetic sample, MHD header variants, CSV errors and the row limit. In headless Firefox it checks file import, the flat warning, the export action, clearing, zero resource requests, console errors and a 400 px layout.

The automated tests use synthetic data. On 2026-11-28 the parsing code also read two MHD CSVs (versions 1.7 and 5.26, with 18,570 and 228 data rows). For the first five channels of each, the counts, minimums, maximums and means matched a separate Python calculation. Those logs are not included. Other loggers, Chrome, Safari and physical phones were not tested.

## Paid app

For wide-open-throttle pull tables and flags against limits you set, see the [AInventor ECU Log Datalog Analyzer](https://ainventor.gumroad.com/l/tune-log-analyzer?utm_source=github&utm_medium=readme&utm_campaign=mhd-log-parser).

Not affiliated with MHD or BMW. Released under the [MIT License](LICENSE).
