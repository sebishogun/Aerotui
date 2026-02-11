# UIUC Airfoil Coordinates Database

This directory contains airfoil coordinate data from the **UIUC Airfoil Coordinates Database**, maintained by Professor Michael Selig at the University of Illinois at Urbana-Champaign.

## Source

- **Database:** UIUC Airfoil Coordinates Database
- **Maintainer:** Prof. Michael S. Selig, Department of Aerospace Engineering, University of Illinois at Urbana-Champaign
- **URL:** https://m-selig.ae.illinois.edu/ads/coord_database.html

## Format

Files are in Selig format (`.dat`):
- First line: airfoil name
- Subsequent lines: `x y` coordinate pairs
- Coordinates trace from trailing edge upper surface, around the leading edge, to trailing edge lower surface

Some files (e.g., `30p-30n.dat`) contain multi-element airfoil data with element separators (`# Slat`, `# Main Element`, `# Flap`).

## Attribution

This data is redistributed for educational and research purposes with attribution to:

> Selig, M.S., "UIUC Airfoil Coordinates Database," University of Illinois at Urbana-Champaign, Department of Aerospace Engineering.

If you use this data in published work, please cite the original UIUC database and the relevant publications by Prof. Selig.

## License

The UIUC Airfoil Coordinates Database is made freely available for educational and research use. The coordinate data itself consists of geometric descriptions of airfoil shapes, many of which are in the public domain. AeroTUI redistributes this data under the terms of its MIT license with full attribution to the original source.
