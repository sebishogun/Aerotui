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
<td><img src="Images/reynolds.gif" data-align="bottom" width="710" height="532" alt="A graphic showing the derivation of the Reynolds. Reynolds number equals the ratio of inertia to viscous forces." />
<p>As an object moves through the atmosphere, the gas molecules of the atmosphere near the object are disturbed and move around the object. <a href="presar.html">Aerodynamic forces</a> are generated between the gas and the object. The magnitude of these forces depend on the shape of the object, the <a href="vel.html">speed</a> of the object, the <a href="density.html">mass</a> of the gas going by the object and on two other important properties of the gas; the <strong>viscosity</strong>, or stickiness, of the gas and the <strong>compressibility</strong>, or springiness, of the gas. To properly model these effects, aerodynamicists use <a href="airsim.html">similarity parameters</a> which are <a href="ratio.html">ratios</a> of these effects to other forces present in the problem. If two experiments have the same values for the similarity parameters, then the relative importance of the forces are being correctly modeled. Representative values for the properties of <a href="airprop.html">air</a> are given on another page, but the actual value of the parameter depends on the <a href="eqstat.html">state of the gas</a> and on the <a href="atmosi.html">altitude</a>.</p>
<p>Aerodynamic forces depend in a complex way on the <a href="viscosity.html">viscosity</a> of the gas. As an object moves through a gas, the gas molecules stick to the surface. This creates a layer of air near the surface, called a <a href="boundlay.html">boundary layer</a>, which, in effect, changes the shape of the object. The flow of gas reacts to the edge of the boundary layer as if it was the physical surface of the object. To make things more confusing, the boundary layer may <a href="incline.html">separate</a> from the body and create an effective shape much different from the physical shape. And to make it even more confusing, the flow conditions in and near the boundary layer are often <strong>unsteady</strong> (changing in time). The boundary layer is very important in determining the <a href="drageq.html">drag</a> of an object. To determine and predict these conditions, aerodynamicists rely on <a href="tunnel1.html">wind tunnel</a> testing and very sophisticated computer analysis.</p>
<p>The important similarity parameter for viscosity is the <strong>Reynolds number</strong>. The Reynolds number expresses the ratio of <strong>inertial</strong> (resistant to change or motion) forces to <strong>viscous</strong> (heavy and gluey) forces. From a detailed <a href="nseqs.html">analysis</a> of the <a href="conmo.html">momentum conservation equation</a>, the inertial forces are characterized by the product of the density <strong>r</strong> times the velocity <strong>V</strong> times the gradient of the velocity <strong>dV/dx</strong>. The viscous forces are characterized by the dynamic viscosity coefficient <strong>mu</strong> times the second gradient of the velocity <strong>d^2V/dx^2</strong>. The Reynolds number <strong>Re</strong> then becomes:</p>
<p>Re = (r * V * dV/dx) / (mu * d^2V/dx^2)</p>
<p>The gradient of the velocity is proportional to the velocity divided by a length scale <strong>L</strong>. Similarly, the second derivative of the velocity is proportional to the velocity divided by the square of the length scale. Then:</p>
<p>Re = (r * V * V/L) / (mu * V / L^2)</p>
<p>Re = (r * V * L) / mu</p>
<p>The Reynolds number is a dimensionless number. High values of the parameter (on the order of 10 million) indicate that viscous forces are small and the flow is essentially inviscid. The <a href="eulerqs.html">Euler equations</a> can then be used to model the flow. Low values of the parameter (on the order of 1 hundred) indicate that viscous forces must be considered.</p>
<p>The Reynolds number can be further simplified if we use the <a href="viscosity.html">kinematic viscosity</a> <strong>nu</strong> that is euqal to the dynamic viscosity divided by the density:</p>
<p>nu = mu / r</p>
<p>Re = V * L / nu</p>
<p>Here's a JavaScript program to calculate the coefficient of viscosity and the Reynolds number for different altitude, length, and speed.</p>
<p>Due to IT security concerns, many users are currently experiencing problems running NASA Glenn educational applets. The applets are slowly being updated, but it is a lengthy process. If you are familiar with Java Runtime Environments (JRE), you may want to try downloading the applet and running it on an Integrated Development Environment (IDE) such as Netbeans or Eclipse. The following are tutorials for running Java applets on either IDE:<br />
<a href="https://netbeans.org/kb/docs/web/applets.html">Netbeans<img src="Images/external.jpg" /></a><br />
<a href="http://people.cs.uchicago.edu/~kaharris/10200/tutorials/eclipse/applet.html">Eclipse<img src="Images/external.jpg" /></a></p>
<div id="content-wrapper">
<div>
<h1 id="similarity-parameter-calculator">Similarity Parameter Calculator</h1>
</div>
<div id="container">
<div class="widget">
<div id="list">
Units: Imperial Units Metric Units Planet: Earth Mars Altitude Length
<div id="spM">
Speed Mach
</div>
</div>
</div>
Compute
</div>
<p>Please Input Altitude, Speed, and Length Scale</p>
<div id="allInputs">
<div id="inputTitle">
Input
</div>
<div id="userInput1">
&#10;</div>
<div id="userInput2">
&#10;</div>
<div id="userInput3">
&#10;</div>
<div id="input1Unit">
feet
</div>
<div id="input2Unit">
mph
</div>
<div id="input3Unit">
feet
</div>
</div>
<div id="output">
<div id="outputTitle">
Output
</div>
<div id="outSection1">
Speed/Mach Number
</div>
<div id="outputSpeed">
Speed
</div>
<div id="outputSoS">
Speed of Sound
</div>
<div id="outputDyn">
Dynamic Press
</div>
<div id="outputMach">
Mach #
</div>
<div id="outSection2">
Compressibility
</div>
<div id="outputPs">
P static
</div>
<div id="outputPt">
P total
</div>
<div id="outputTs">
T static
</div>
<div id="outputTt">
T total
</div>
<div id="outSection3">
Viscosity
</div>
<div id="outputDen">
Density
</div>
<div id="outputDynV">
Dynamic Coef.
</div>
<div id="outputKinV">
Kinematic Coef.
</div>
<div id="outputReynold">
Reynold's #
</div>
<div id="output1">
&#10;</div>
<div id="output2">
&#10;</div>
<div id="output3">
&#10;</div>
<div id="output4">
&#10;</div>
<div id="output5">
&#10;</div>
<div id="output6">
&#10;</div>
<div id="output7">
&#10;</div>
<div id="output8">
&#10;</div>
<div id="output9">
&#10;</div>
<div id="output10">
&#10;</div>
<div id="output11">
&#10;</div>
<div id="output12">
&#10;</div>
<div id="out1Unit">
&#10;</div>
<div id="out2Unit">
&#10;</div>
<div id="out3Unit">
&#10;</div>
<div id="out5Unit">
&#10;</div>
<div id="out6Unit">
&#10;</div>
<div id="out7Unit">
&#10;</div>
<div id="out8Unit">
&#10;</div>
<div id="out9Unit">
&#10;</div>
<div id="out10Unit">
&#10;</div>
<div id="out11Unit">
&#10;</div>
</div>
</div>
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
<br />
&#10;<p>This page shows an interactive Java applet which calculates the viscosity coefficient and the Reynolds number for an input velocity, length, and altitude.</p>
<p>To change input values, click on the input box (black on white), backspace over the input value, type in your new value, and <strong>hit the Enter key on the keyboard</strong> (this sends your new value to the program). You will see the output boxes (yellow on black) change value. You can use either Imperial or Metric units and you can input either the Mach number or the speed by using the menu buttons. Just click on the menu button and click on your selection. The non-dimensional Mach number and Reynolds number are displayed in white on blue boxes. If you are an experienced user of this calculator, you can use a <a href="airsimu.html">sleek version</a> of the program which loads faster on your computer and does not include these instructions. You can also download your own copy of the program to run off-line by clicking on this button:</p>
<p><a href="javplts/spcal/SPCal.zip"><img src="Images/butd.gif" data-border="0" data-align="bottom" width="145" height="31" alt="Button to Download a Copy of the Program" /></a></p>
<p>For some problems we can divide the Reynolds by the length scale to obtain the Reynolds number per foot <strong>Ref</strong>. This is given by:</p>
<p>Ref = V / nu</p>
<p>The Reynolds number per foot (or per meter) is obviously not a non-dimensional number like the Reynolds number. You can determine the Reynolds number per foot using the calculator by specifycing the length scale to be 1 foot.</p>
<hr />
<strong>Activities:</strong><br />
&#10;<hr />
<strong><a href="guided.htm">Guided Tours</a></strong>
<ul class="task-list">
</ul>
<hr />
<br />
&#10;<p><strong>Navigation ..</strong></p>
<a href="shortt.html"><img src="Images/butwtn.gif" data-border="0" data-align="bottom" width="152" height="29" alt="Button to Display Wind Tunnel Index" /></a> <a href="shortp.html"><img src="Images/butpi.gif" data-border="0" data-align="bottom" width="145" height="31" alt="Button to Display Propulsion Index" /></a> <a href="short.html"><img src="Images/butai.gif" data-border="0" data-align="bottom" width="163" height="31" alt="Button to Display Aerodynamics Index" /></a> <a href="shortc.html"><img src="Images/butci.gif" data-border="0" data-align="bottom" width="151" height="32" alt="Button to Display Hi Speed Aero Index" /></a> <a href="shorth.html"><img src="Images/buthi.gif" data-border="0" data-align="bottom" width="151" height="31" alt="Button to Display Hypersonic Aero Index" /></a><br />
&#10;<a href="index.html">Beginner's Guide Home Page</a></td>
</tr>
</tbody>
</table>

 

     [<img src="Images/logo_first_gov.gif" data-border="0" width="125" height="42" alt="First Gov Image" />](http://www.firstgov.gov/)

  
<a href="http://www.hq.nasa.gov/office/oig/hq/hotline.html" class="bodygray" target="_blank">+ Inspector General Hotline</a>  
<a href="http://www.hq.nasa.gov/office/codee/nofear.html" class="bodygray" target="_blank">+ Equal Employment Opportunity Data Posted Pursuant to the No Fear Act</a>  
<a href="http://www.nasa.gov/about/budget/index.html" class="bodygray" target="_blank">+ Budgets, Strategic Plans and Accountability Reports</a>  
<a href="http://www.hq.nasa.gov/office/pao/FOIA/agency/" class="bodygray" target="_blank">+ Freedom of Information Act</a>  
<a href="http://www.nasa.gov/about/highlights/HP_Management.html" class="bodygray" target="_blank">+ The President's Management Agenda</a>  
<a href="http://www.nasa.gov/about/highlights/HP_Privacy.html" class="bodygray" target="_blank">+ NASA Privacy Statement, Disclaimer,</a>  
<a href="http://www.nasa.gov/about/highlights/HP_Privacy.html" class="bodygray" target="_blank">and Accessibility Certification</a>

 

<img src="Images/logo_nasa_self.gif" width="49" height="48" alt="NASA Logo" />   

var="LAST_MODIFIED" --\>  

<a href="http://www.nasa.gov/centers/glenn/about/contact_us.html" class="bodygray" target="_blank">+ Contact Glenn</a>
