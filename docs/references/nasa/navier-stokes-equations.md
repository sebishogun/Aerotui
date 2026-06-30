[<img src="Images/logo_nasa.gif" data-border="0" width="288" height="51" alt="NASA Logo - Web Link to NASA.gov" />](http://www.nasa.gov)

<a href="#" class="bodygray">+ Text Only Site</a>  
<a href="#" class="bodygray">+ Non-Flash Version</a>  
<a href="http://www.nasa.gov/centers/glenn/about/contact_us.html" class="bodygray" target="_blank">+ Contact Glenn</a>

<img src="Images/title_find_it_sm.gif" title="FIND IT @ NASA" data-border="0" width="92" height="16" alt="FIND IT @ NASA" />

<img src="Images/spacer.gif" data-border="0" width="1" height="1" />

[<img src="Images/button_go.gif" title="Go" id="Go" data-border="0" width="38" height="20" alt="Go" />](javascript:document.search.submit();)

|  |  |  |  |  |  |
|----|----|----|----|----|----|
| [<img src="Images/nav_top_0_0.gif" data-border="0" data-align="bottom" width="123" height="25" alt="ABOUT NASA" />](http://www.nasa.gov/about/highlights/index.html) | [<img src="Images/nav_top_1_0.gif" data-border="0" data-align="bottom" width="140" height="25" alt="NEWS AND EVENTS" />](http://www.nasa.gov/news/highlights/index.html) | [<img src="Images/nav_top_2_0.gif" data-border="0" data-align="bottom" width="119" height="25" alt="MULTIMEDIA" />](http://www.nasa.gov/multimedia/highlights/index.html) | [<img src="Images/nav_top_3_0.gif" data-border="0" data-align="bottom" width="106" height="25" alt="MISSIONS" />](http://www.nasa.gov/missions/highlights/index.html) | [<img src="Images/nav_top_4_0.gif" data-border="0" data-align="bottom" width="101" height="25" alt="MyNASA" />](http://mynasa.nasa.gov/portal/site/mynasa/index.jsp?bandwidth=high) | [<img src="Images/nav_top_5_0.gif" data-border="0" data-align="bottom" width="141" height="25" alt="WORK FOR NASA" />](http://www.nasa.gov/about/career/index.html) |

<table width="98%" data-border="0" data-align="center" data-cellpadding="0" data-cellspacing="0">
<colgroup>
<col style="width: 100%" />
</colgroup>
<tbody>
<tr>
<td><img src="Images/nseqs.gif" data-align="bottom" width="710" height="532" alt="The Navier-Stokes equations of fluid dynamics in three-dimensional, unsteady form." />
<p>On this slide we show the three-dimensional unsteady form of the <strong>Navier-Stokes Equations</strong>. These equations describe how the velocity, <a href="pressure.html">pressure</a>, <a href="temptr.html">temperature</a>, and <a href="fluden.html">density</a> of a moving <a href="state.html">fluid</a> are related. The equations were derived independently by G.G. Stokes, in England, and M. Navier, in France, in the early 1800's. The equations are extensions of the <a href="eulereqs.html">Euler Equations</a> and include the effects of <a href="airsim.html">viscosity</a> on the flow. These equations are very complex, yet undergraduate engineering students are taught how to derive them in a process very similar to the derivation that we present on the <a href="conmo.html">conservation of momentum</a> web page.</p>
<p>The equations are a set of coupled <strong>differential equations</strong> and could, in theory, be solved for a given flow problem by using methods from <strong>calculus</strong>. But, in practice, these equations are too difficult to solve analytically. In the past, engineers made further approximations and simplifications to the equation set until they had a group of equations that they could solve. Recently, high speed computers have been used to solve approximations to the equations using a variety of techniques like finite difference, finite volume, finite element, and spectral methods. This area of study is called <strong>Computational Fluid Dynamics</strong> or <strong>CFD</strong>.</p>
<p>The Navier-Stokes equations consists of a time-dependent continuity equation for <a href="mass.html">conservation of mass</a>, three time-dependent <a href="conmo.html">conservation of momentum</a> equations and a time-dependent <a href="thermo1f.html">conservation of energy</a> equation. There are four independent variables in the problem, the <strong>x</strong>, <strong>y</strong>, and <strong>z</strong> spatial coordinates of some domain, and the time <strong>t</strong>. There are six dependent variables; the pressure <strong>p</strong>, density <strong>r</strong>, and temperature <strong>T</strong> (which is contained in the energy equation through the total energy <strong>Et</strong>) and three <a href="vectpart.html">components</a> of the velocity <a href="vectors.html">vector</a>; the <strong>u</strong> component is in the <strong>x</strong> direction, the <strong>v</strong> component is in the <strong>y</strong> direction, and the <strong>w</strong> component is in the <strong>z</strong> direction, All of the dependent variables are <a href="function.html">functions</a> of all four independent variables. The differential equations are therefore <strong>partial</strong> differential equations and not the <strong>ordinary</strong> differential equations that you study in a beginning calculus class.</p>
<p>You will notice that the differential symbol is different than the usual "d /dt" or "d /dx" that you see for ordinary differential equations. The symbol "<img src="del.gif" data-align="middle" alt="partial" />" is is used to indicate <strong>partial derivatives</strong>. The symbol indicates that we are to hold all of the independent variables fixed, except the variable next to symbol, when computing a derivative. The set of equations are:</p>
<p>Continuity: <img src="del.gif" data-align="middle" alt="partial" />r/<img src="del.gif" data-align="middle" alt="partial" />t + <img src="del.gif" data-align="middle" alt="partial" />(r * u)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(r * v)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(r * w)/<img src="del.gif" data-align="middle" alt="partial" />z = 0</p>
<p>X - Momentum: <img src="del.gif" data-align="middle" alt="partial" />(r * u)/<img src="del.gif" data-align="middle" alt="partial" />t + <img src="del.gif" data-align="middle" alt="partial" />(r * u^2)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(r * u * v)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(r * u * w)/<img src="del.gif" data-align="middle" alt="partial" />z = - <img src="del.gif" data-align="middle" alt="partial" />p/<img src="del.gif" data-align="middle" alt="partial" />x</p>
<p>+ 1/Re * { <img src="del.gif" data-align="middle" alt="partial" />tauxx/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />tauxy/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />tauxz/<img src="del.gif" data-align="middle" alt="partial" />z}</p>
<p>Y - Momentum: <img src="del.gif" data-align="middle" alt="partial" />(r * v)/<img src="del.gif" data-align="middle" alt="partial" />t + <img src="del.gif" data-align="middle" alt="partial" />(r * u * v)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(r * v^2)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(r * v * w)/<img src="del.gif" data-align="middle" alt="partial" />z = - <img src="del.gif" data-align="middle" alt="partial" />p/<img src="del.gif" data-align="middle" alt="partial" />y</p>
<p>+ 1/Re * { <img src="del.gif" data-align="middle" alt="partial" />tauxy/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />tauyy/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />tauyz/<img src="del.gif" data-align="middle" alt="partial" />z}</p>
<p>Z - Momentum: <img src="del.gif" data-align="middle" alt="partial" />(r * w)/<img src="del.gif" data-align="middle" alt="partial" />t + <img src="del.gif" data-align="middle" alt="partial" />(r * u * w)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(r * v * w)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(r * w^2)/<img src="del.gif" data-align="middle" alt="partial" />z = - <img src="del.gif" data-align="middle" alt="partial" />p/<img src="del.gif" data-align="middle" alt="partial" />z</p>
<p>+ 1/Re * { <img src="del.gif" data-align="middle" alt="partial" />tauxz/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />tauyz/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />tauzz/<img src="del.gif" data-align="middle" alt="partial" />z}</p>
<p>Energy: <img src="del.gif" data-align="middle" alt="partial" />Et/<img src="del.gif" data-align="middle" alt="partial" />t + <img src="del.gif" data-align="middle" alt="partial" />(u * Et)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(v * Et)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(w * Et)/<img src="del.gif" data-align="middle" alt="partial" />z = - <img src="del.gif" data-align="middle" alt="partial" />(r * u)/<img src="del.gif" data-align="middle" alt="partial" />x - <img src="del.gif" data-align="middle" alt="partial" />(r * v)/<img src="del.gif" data-align="middle" alt="partial" />y - <img src="del.gif" data-align="middle" alt="partial" />(r * w)/<img src="del.gif" data-align="middle" alt="partial" />z</p>
<p>- 1/(Re*Pr) * { <img src="del.gif" data-align="middle" alt="partial" />qx/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />qy/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />qz/<img src="del.gif" data-align="middle" alt="partial" />z}</p>
<p>+ 1/Re * {<img src="del.gif" data-align="middle" alt="partial" />(u * tauxx + v * tauxy + w * tauxz)/<img src="del.gif" data-align="middle" alt="partial" />x + <img src="del.gif" data-align="middle" alt="partial" />(u * tauxy + v * tauyy + w * tauyz)/<img src="del.gif" data-align="middle" alt="partial" />y + <img src="del.gif" data-align="middle" alt="partial" />(u * tauxz + v * tauyz + w * tauzz)/<img src="del.gif" data-align="middle" alt="partial" />z}</p>
<p>where Re is the <a href="airsim.html">Reynolds number</a> which is a similarity parameter that is the ratio of the scaling of the inertia of the flow to the viscous forces in the flow. The <strong>q</strong> variables are the heat flux components and Pr is the Prandtl number which is a similarity parameter that is the ratio of the viscous stresses to the thermal stresses. The <strong>tau</strong> variables are components of the <strong>stress tensor</strong>. A tensor is generated when you multiply two vectors in a certain way. Our velocity vector has three components; the stress tensor has nine components. Each component of the stress tensor is itself a second derivative of the velocity components.</p>
<p>The terms on the left hand side of the momentum equations are called the <strong>convection terms</strong> of the equations. <a href="gasprop.html">Convection</a> is a physical process that occurs in a flow of gas in which some property is transported by the ordered motion of the flow. The terms on the right hand side of the momentum equations that are multiplied by the inverse Reynolds number are called the <strong>diffusion terms</strong>. <a href="gasprop.html">Diffusion</a> is a physical process that occurs in a flow of gas in which some property is transported by the random motion of the molecules of the gas. Diffusion is related to the stress tensor and to the viscosity of the gas. Turbulence, and the generation of <a href="boundlay.html">boundary layers</a>, are the result of diffusion in the flow. The Euler equations contain only the convection terms of the Navier-Stokes equations and can not, therefore, model boundary layers. There is a special simplification of the Navier-Stokes equations that describe boundary layer flows.</p>
<p>Notice that all of the dependent variables appear in each equation. To solve a flow problem, you have to solve all five equations simultaneously; that is why we call this a <strong>coupled</strong> system of equations. There are actually some other equation that are required to solve this system. We only show five equations for six unknowns. An <a href="eqstat.html">equation of state</a> relates the pressure, temperature, and density of the gas. And we need to specify all of the terms of the stress tensor. In CFD the stress tensor terms are often approximated by a turbulence model.</p>
<hr />
<strong>Activities:</strong><br />
&#10;<hr />
<strong><a href="guided.htm">Guided Tours</a></strong>
<ul class="task-list">
</ul>
<hr />
<br />
&#10;<p><strong>Navigation ..</strong></p>
<a href="short.html"><img src="Images/butai.gif" data-border="0" data-align="bottom" width="163" height="31" alt="Button to Display Aerodynamics Index" /></a> <a href="shortp.html"><img src="Images/butpi.gif" data-border="0" data-align="bottom" width="145" height="31" alt="Button to Display Propulsion Index" /></a> <a href="shorth.html"><img src="Images/buthi.gif" data-border="0" data-align="bottom" width="151" height="31" alt="Button to Display Hypersonic Aero Index" /></a><br />
&#10;<a href="index.html">Beginner's Guide Home Page</a></td>
</tr>
</tbody>
</table>

 

<table width="100%" data-border="0" data-cellspacing="0" data-cellpadding="0">
<colgroup>
<col style="width: 25%" />
<col style="width: 25%" />
<col style="width: 25%" />
<col style="width: 25%" />
</colgroup>
<tbody>
<tr>
<td width="155" data-valign="top">     <a href="http://www.firstgov.gov/"><img src="Images/logo_first_gov.gif" data-border="0" width="125" height="42" alt="First Gov Image" /></a></td>
<td width="251"><p><br />
<a href="http://www.hq.nasa.gov/office/oig/hq/hotline.html" class="bodygray" target="_blank">+ Inspector General Hotline</a><br />
<a href="http://www.hq.nasa.gov/office/codee/nofear.html" class="bodygray" target="_blank">+ Equal Employment Opportunity Data Posted Pursuant to the No Fear Act</a><br />
<a href="http://www.nasa.gov/about/budget/index.html" class="bodygray" target="_blank">+ Budgets, Strategic Plans and Accountability Reports</a><br />
<a href="http://www.hq.nasa.gov/office/pao/FOIA/agency/" class="bodygray" target="_blank">+ Freedom of Information Act</a><br />
<a href="http://www.nasa.gov/about/highlights/HP_Management.html" class="bodygray" target="_blank">+ The President's Management Agenda</a><br />
<a href="http://www.nasa.gov/about/highlights/HP_Privacy.html" class="bodygray" target="_blank">+ NASA Privacy Statement, Disclaimer,</a><br />
<a href="http://www.nasa.gov/about/highlights/HP_Privacy.html" class="bodygray" target="_blank">and Accessibility Certification</a></p>
<p> </p></td>
<td style="text-align: right;" data-valign="top"><img src="Images/logo_nasa_self.gif" width="49" height="48" alt="NASA Logo" />   </td>
<td width="200" data-valign="top"><br />
Editor: <a href="mailto:nancy.r.hall@nasa.gov" class="bodygray">Nancy Hall</a><br />
NASA Official: <a href="mailto:nancy.r.hall@nasa.gov" class="bodygray">Nancy Hall</a><br />
Last Updated: May 13 2021<br />
<a href="http://www.nasa.gov/centers/glenn/about/contact_us.html" class="bodygray" target="_blank">+ Contact Glenn</a></td>
</tr>
</tbody>
</table>
