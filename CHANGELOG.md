
# Changelog

This package strictly follows [Semantic Versioning](https://semver.org).

## v3.0.2 (unreleased)

## v3.0.1 (2027-01-02)

### License

  * Changed the license from MIT to the same terms as Perl itself (`Artistic-1.0-Perl OR GPL-1.0-or-later`), because
    `SQLGenerator` follows the code of [SQL::Abstract](https://metacpan.org/pod/SQL::Abstract).

### Bug Fixes

  * Fixed inserts with many rows, and empty arrays in `orderBy`, taking time or memory that no limit counted. An insert
    with very many rows that leave out most of very many columns is an error now.
  * Improved documentation to explain how to use data from outside as a value in conditions.

## v3.0.0 (2026-12-29)

### Breaking Changes

  * Removed support for Node.js versions older than 22.19.

### Features

  * Added `SQLGenerator` class to generate statements from data structures.

## v2.0.0 (2026-10-24)

### Breaking Changes

  * Removed support for Node.js versions older than 22.18.

## v1.2.5 (2026-05-08)

### Security

  * Fixed a SQL injection vulnerability in `escapeLiteral` and `escapeIdentifier` where non-string inputs (such as
    arrays) bypassed escaping. Inputs are now coerced to strings before escaping. Reported by sakura (se0r12).

## v1.2.0 (2022-08-10)

### Features

  * Added `escapeLiteral` and `escapeIdentifier` utility functions.

## v1.1.0 (2022-08-10)

### Features

  * Added support for `?` placeholders.

## v1.0.0 (2022-08-09)

First major release.
