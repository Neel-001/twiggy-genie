"""Import the official archive as local-only fixtures and check CSV parity."""

import argparse
import csv
import hashlib
import io
import json
import os
import stat
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = 'twiggy_genie_v1'
FILES = {'README.md', 'restaurants.json', 'restaurants.csv',
         'dishes.json', 'dishes.csv', 'intents.json'}


def read_archive(path):
    contents = {}
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            folder, separator, name = entry.filename.partition('/')
            if entry.filename == f'{DIRECTORY}/' and entry.is_dir():
                continue
            file_type = stat.S_IFMT(entry.external_attr >> 16)
            if (folder != DIRECTORY or not separator or name not in FILES
                    or file_type not in (0, stat.S_IFREG) or name in contents
                    or entry.file_size > 2_000_000):
                raise ValueError('Unexpected, duplicate, or oversized archive member')
            with archive.open(entry) as source:
                data = source.read(entry.file_size + 1)
                if len(data) != entry.file_size:
                    raise ValueError('Archive member size mismatch')
                contents[name] = data
    if contents.keys() != FILES:
        raise ValueError('Archive is missing required files')
    return contents


def verify_csv(contents, name):
    json_rows = json.loads(contents[f'{name}.json'])
    stream = io.StringIO(contents[f'{name}.csv'].decode('utf-8'), newline='')
    csv_rows = list(csv.DictReader(stream))
    if len(csv_rows) != len(json_rows):
        raise ValueError(f'{name}: JSON and CSV row counts differ')
    for index, (json_row, csv_row) in enumerate(zip(json_rows, csv_rows), start=1):
        expected = {}
        for key, value in json_row.items():
            if isinstance(value, list):
                expected[key] = ';'.join(value)
            elif isinstance(value, bool):
                expected[key] = str(value).lower()
            else:
                expected[key] = str(value)
        actual = dict(csv_row)
        for key, value in json_row.items():
            if isinstance(value, bool) and actual.get(key) is not None:
                actual[key] = actual[key].lower()
        if actual != expected:
            raise ValueError(f'{name}: JSON and CSV differ at row {index}')
    return len(json_rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    archive = parser.parse_args().archive
    if archive.stat().st_size > 5_000_000:
        parser.error('Archive exceeds 5 MB')

    try:
        contents = read_archive(archive)
        restaurant_count = verify_csv(contents, 'restaurants')
        dish_count = verify_csv(contents, 'dishes')
        target = ROOT / 'data' / DIRECTORY
        if target.is_symlink():
            raise ValueError('Dataset destination cannot be a symlink')
        target.mkdir(exist_ok=True)
        for name, data in contents.items():
            with tempfile.NamedTemporaryFile(dir=target, delete=False) as temp_file:
                temp_path = Path(temp_file.name)
                try:
                    temp_file.write(data)
                    temp_file.close()
                    os.replace(temp_path, target / name)
                finally:
                    temp_path.unlink(missing_ok=True)
    except (ValueError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        # Keep invalid source content out of the terminal even on decoding failure.
        if isinstance(error, (UnicodeError, json.JSONDecodeError)):
            parser.error('Invalid dataset text or JSON')
        parser.error(str(error))

    fingerprint = hashlib.sha256(archive.read_bytes()).hexdigest()
    print(f'Imported {len(contents)} files. CSV parity: {restaurant_count} restaurants, {dish_count} dishes.')
    print(f'Archive SHA-256: {fingerprint}')


if __name__ == '__main__':
    main()
