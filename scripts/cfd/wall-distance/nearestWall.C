// SPDX-License-Identifier: GPL-3.0-or-later
// Diagnostic OpenFOAM Foundation 13 patch-distance method. Serial only.
#include "patchDistMethod.H"
#include "fvMesh.H"
#include "volFields.H"
#include "treeDataFace.H"
#include "indexedOctree.H"
#include "DynamicList.H"
#include "Pstream.H"
#include "addToRunTimeSelectionTable.H"
#include <cmath>

namespace Foam
{
namespace patchDistMethods
{
class aerotuiNearestWall : public patchDistMethod
{
    bool calculate(volScalarField& y, volVectorField* n)
    {
        DynamicList<label> wallFaces;
        treeBoundBox bounds(treeBoundBox::invertedBox);
        forAll(mesh_.boundaryMesh(), patchi)
        {
            if (!patchIndices_.found(patchi)) continue;
            const polyPatch& patch = mesh_.boundaryMesh()[patchi];
            forAll(patch, localFace)
            {
                const label facei = patch.start() + localFace;
                wallFaces.append(facei);
                forAll(mesh_.faces()[facei], vertex)
                {
                    const point& p = mesh_.points()[mesh_.faces()[facei][vertex]];
                    bounds.min() = min(bounds.min(), p);
                    bounds.max() = max(bounds.max(), p);
                }
            }
        }
        if (wallFaces.empty())
        {
            FatalErrorInFunction << "No wall faces selected" << exit(FatalError);
        }
        const scalar padding = max(bounds.mag()*1e-8, scalar(1e-12));
        bounds.min() -= vector(padding, padding, padding);
        bounds.max() += vector(padding, padding, padding);
        indexedOctree<treeDataFace> tree
        (
            treeDataFace(true, mesh_, wallFaces), bounds, 12, 10, 3.0
        );
        const vectorField& centres = mesh_.C().primitiveField();
        scalarField& distances = y.primitiveFieldRef();
        forAll(centres, celli)
        {
            const pointIndexHit nearest = tree.findNearest(centres[celli], sqr(great));
            if (!nearest.hit())
            {
                FatalErrorInFunction << "No nearest wall for cell " << celli << exit(FatalError);
            }
            const vector towardWall = nearest.hitPoint() - centres[celli];
            const scalar distance = mag(towardWall);
            if (!std::isfinite(distance) || distance <= 0)
            {
                FatalErrorInFunction << "Invalid wall distance for cell " << celli << exit(FatalError);
            }
            distances[celli] = distance;
            if (n) n->primitiveFieldRef()[celli] = towardWall / distance;
        }
        forAll(mesh_.boundaryMesh(), patchi)
        {
            if (!patchIndices_.found(patchi)) continue;
            y.boundaryFieldRef()[patchi] == scalar(0);
            if (n) n->boundaryFieldRef()[patchi] == mesh_.boundary()[patchi].nf();
        }
        y.correctBoundaryConditions();
        if (n) n->correctBoundaryConditions();
        Info << "AeroTUI nearest-wall distances: " << centres.size()
             << " cells, " << wallFaces.size() << " wall faces" << endl;
        return false;
    }
public:
    TypeName("aerotuiNearestWall");
    aerotuiNearestWall(const dictionary&, const fvMesh& mesh, const labelHashSet& patchIDs)
    : patchDistMethod(mesh, patchIDs)
    {
        if (Pstream::parRun())
        {
            FatalErrorInFunction << "aerotuiNearestWall is a serial diagnostic; distributed wall search is not implemented"
                                << exit(FatalError);
        }
    }
    virtual bool correct(volScalarField& y) { return calculate(y, nullptr); }
    virtual bool correct(volScalarField& y, volVectorField& n) { return calculate(y, &n); }
};
defineTypeNameAndDebug(aerotuiNearestWall, 0);
addToRunTimeSelectionTable(patchDistMethod, aerotuiNearestWall, dictionary);
}
}
